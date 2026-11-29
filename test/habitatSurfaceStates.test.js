'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { makeDocument, parseHtml } = require('./fakeDom');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));

function surface(modules, ids) {
  const document = makeDocument();
  document.querySelector = s => document.body.querySelector(s);
  document.querySelectorAll = s => document.body.querySelectorAll(s);
  const nodes = {};
  for (const id of ids.split(' ')) {
    const el = nodes[id] = document.createElement('div');
    el.id = id;
    el.isConnected = true;
    document.body.appendChild(el);
  }
  const timers = new Map();
  const schedule = (fn, ms) => { timers.set(fn, ms); return fn; };
  const requests = [];
  const context = vm.createContext({
    document, t: k => k, console, Event, URL, CSS: { escape: s => s },
    setTimeout: schedule, clearTimeout: fn => timers.delete(fn),
    AbortController, // This WebView has no AbortSignal.timeout.
    fetch(url, { signal }) {
      requests.push(url);
      return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
    },
  });
  vm.runInContext(read('public/js/surface-state.js'), context);
  const app = { currentChannel: 'room', channels: [], socket: { connected: true, emit: (...args) => requests.push(args) } };
  for (const name of modules.split(' ')) {
    const source = read('public/js/modules/app-' + name + '.js').replace(/^import .*;$/mg, '');
    Object.assign(app, vm.runInContext('(() => {\n' + source.replace('export default', 'return') + '\n})()', context));
  }
  function expire(deadline = 10000) {
    assert.ok([...timers.values()].includes(deadline), `no timer for ${deadline} ms`);
    for (const [fn, ms] of [...timers]) {
      if (ms !== deadline) continue;
      timers.delete(fn);
      fn();
    }
  }
  return { app, nodes, document, requests, context, expire, timers };
}

function expectFailure(host, key) {
  const line = host.querySelector('[role="alert"]');
  assert.ok(line);
  assert.match(line.textContent, new RegExp(key));
  assert.equal(line.querySelector('button').textContent, 'history.retry');
  return line.querySelector('button');
}

for (const [name, module, ids, open, key, event] of [
  ['docked and floating pins', 'message-tools', 'pinned-list pins-pip-list', app => app._requestPins(), 'pins_failed', 'get-pinned-messages'],
  ['files and media', 'media-gallery', 'media-gallery-body', app => app._requestChannelList('get-channel-media'), 'media_failed', 'get-channel-media'],
  ['thread list', 'media-gallery', 'threads-list-body', app => app._requestChannelList('get-channel-threads'), 'threads_failed', 'get-channel-threads'],
  ['member list', 'users', 'online-users', app => app._waitForRoster(false, 'room'), 'members_failed', 'enter-channel'],
  ['voice roster', 'users', 'voice-users', app => app._waitForRoster(true, 'room'), 'voice_failed', 'request-voice-users'],
  ['DM list', 'channels', 'dm-list', app => app._dmSnapshotState(), 'dm_failed', 'get-channels'],
  ['invite list', 'admin-controls', 'invite-codes-list', app => app._requestInviteCodes(), 'invites_failed', 'get-invite-codes'],
]) {
  test(name + ' ends a silent read and retries from the status line', () => {
    const { app, nodes, expire, requests } = surface(module, ids);
    open(app);
    for (const host of Object.values(nodes)) assert.equal(host.firstChild.getAttribute('role'), 'status');
    expire();
    const buttons = Object.values(nodes).map(host => expectFailure(host, key));
    buttons.at(-1).dispatch('click');
    assert.equal(requests.at(-1)[0], event);
    for (const host of Object.values(nodes)) host.textContent = 'fresh rows';
    expire();
    for (const host of Object.values(nodes)) assert.equal(host.textContent, 'fresh rows');
  });
}

for (const query of ['some words', 'mentions:me']) {
  test('search ' + query + ' ends a silent page and retries the same query', () => {
    const { app, nodes, requests, expire } = surface('search', 'search-panel search-panel-list search-panel-count search-panel-loading');
    app._searchState = {};
    app._searchRun(query, 3);
    assert.equal(nodes['search-panel-list'].getAttribute('aria-busy'), 'true');
    assert.equal(nodes['search-panel-list'].hidden, true);
    expire();
    assert.equal(nodes['search-panel-list'].getAttribute('aria-busy'), 'false');
    assert.equal(nodes['search-panel-list'].hidden, false);
    assert.equal(nodes['search-panel-loading'].style.display, 'none');
    expectFailure(nodes['search-panel-list'], 'search_failed').dispatch('click');
    assert.equal(requests.at(-1)[1].query, query);
    assert.equal(requests.at(-1)[1].page, 3);
    assert.ok(requests.at(-1)[1].token > requests[0][1].token);
  });
}

test('audit pagination keeps previous rows when the acknowledgement expires', () => {
  const { app, nodes, document } = surface('moderation',
    'audit-log-modal audit-log-list audit-log-filter-action audit-log-filter-actor audit-log-load-more open-audit-log-btn');
  let ack;
  app.socket.timeout = ms => {
    assert.equal(ms, 10000);
    return { emit(event, opts, cb) { assert.equal(event, 'get-audit-log'); ack = cb; } };
  };
  app._setupAuditLog();
  nodes['open-audit-log-btn'].dispatch('click');
  const list = nodes['audit-log-list'];
  assert.equal(list.firstChild.getAttribute('role'), 'status');
  ack(new Error('timeout'));
  expectFailure(list, 'load_failed').dispatch('click');
  const row = document.createElement('div');
  row.className = 'audit-log-row';
  list.replaceChildren(row);
  nodes['audit-log-load-more'].dispatch('click');
  ack(new Error('timeout'));
  assert.equal(list.firstChild, row);
  expectFailure(list, 'load_failed');
});

for (const [method, key] of [['Filter', 'mtf'], ['Manage', 'mtm']]) {
  test('gallery tag ' + method + ' replaces a timed out list and ignores old queries', () => {
    const { app, nodes } = surface('media-gallery', key + '-input ' + key + '-list');
    const acks = [];
    app.socket.timeout = ms => {
      assert.equal(ms, 10000);
      return { emit(event, opts, cb) { assert.equal(event, 'search-upload-tags'); acks.push(cb); } };
    };
    app._mediaTagManage = {};
    for (const q of ['a','b']) {
      nodes[key + '-input'].value = q;
      app['_mediaTag' + method + 'Search'](q);
    }
    const list = nodes[key + '-list'];
    acks[0](new Error('stale'));
    assert.equal(list.firstChild.getAttribute('role'), 'status');
    acks[1](new Error('timeout'));
    expectFailure(list, 'tags_failed');
  });
}

for (const query of ['', 'kittens']) {
  test('GIF ' + (query || 'trending') + ' turns a stalled fetch into an inline retry', async () => {
    const { app, nodes, expire, requests } = surface('gif-picker', 'gif-grid');
    const run = query ? app._searchGifs(query) : app._loadTrendingGifs();
    assert.ok(requests[0].includes(query ? '/search?' : '/trending?'));
    expire();
    await run;
    expectFailure(nodes['gif-grid'], query ? 'search_failed' : 'load_failed').dispatch('click');
    assert.equal(requests[1], requests[0]);
  });
}

test('a GIF search marks an empty answer only after the active request completes', async () => {
  const { app, nodes } = surface('gif-picker', 'gif-grid');
  const grid = nodes['gif-grid'];
  let finish;
  app._gifResults = () => new Promise(resolve => { finish = resolve; });
  const older = app._searchGifs('old');
  const stale = finish;
  const current = app._searchGifs('current');
  stale({ results: [] });
  await older;
  assert.equal(grid.firstChild.textContent, 'gifs.searching');
  assert.equal(grid.firstChild.classList.contains('gif-results-empty'), false);
  finish({ results: [] });
  await current;
  assert.equal(grid.firstChild.textContent, 'gifs.no_results');
  assert.ok(grid.firstChild.classList.contains('gif-results-empty'));
});

for (const catalog of ['StandardEmojis', 'CustomEmojis', 'Stickers']) {
  test(catalog + ' clears the picker loading state after a stalled fetch', async () => {
    const { app, nodes, expire } = surface('emoji-stickers', 'emoji-picker');
    const changes = [];
    nodes['emoji-picker']._catalogRefresh = () => changes.push(app._pickerCatalogs[catalog]);
    const run = app['_load' + catalog]();
    expire();
    await run;
    assert.deepEqual(changes, ['loading', 'failed']);
  });
}

test('a full reaction picker retries its catalog in place and keeps bundled reactions available', async () => {
  const { app, document, context, expire, requests } = surface('emoji-picker emoji-stickers', 'unused');
  context.requestAnimationFrame = () => {};
  context.window = {};
  Object.assign(app, { emojiCategories: { Smileys: ['😀'] }, emojiNames: { '😀': 'grinning happy' },
    _skinTone: 'default', _findNamedEmoji: () => null, _getEmojiFavorites: () => [] });
  app._showFullReactionPicker(null, 42, null);
  const panel = document.getElementById('full-reaction-picker');
  const load = app._loadCustomEmojis();
  assert.equal(panel.querySelector('[role="status"]').textContent, 'thread_list.loading');
  expire();
  await load;
  const retry = expectFailure(panel, 'catalog_failed');
  assert.equal(panel.querySelector('.reaction-full-btn').title, ':grinning:');
  retry.dispatch('click');
  assert.deepEqual(requests, ['/api/emojis', '/api/emojis']);
  assert.equal(panel.querySelector('[role="status"]').textContent, 'thread_list.loading');
  expire();
  await tick();
});

function preview() {
  const fixture = surface('link-previews', 'messages');
  const { app, document, context } = fixture;
  document.body.className = 'embed-size-medium';
  context.window = { location: { origin: 'https://example.test' } };
  Object.assign(app, {
    _embedFolded: () => false, _escapeHtml: s => s, _embedHeaderHtml: () => '',
    _wireEmbedControls() {}, _applyEmbedSpoiler() {},
  });
  const host = document.createElement('div');
  const link = { href: 'https://other.test/news', dataset: {}, closest: () => host };
  const open = () => {
    app._fetchLinkPreviews({ querySelectorAll: () => [link] });
    const pending = host.firstChild;
    pending.replaceWith = card => host.replaceChildren(card);
    assert.equal(pending.style.display, 'none');
  };
  return { ...fixture, host, open };
}

test('a preview arriving after the visible deadline replaces Retry without another fetch', async () => {
  const { app, context, host, open, expire, timers } = preview();
  let resolve;
  context.fetch = () => new Promise(r => { resolve = r; });
  open();
  expire(45000);
  await tick();
  expectFailure(host, 'preview_failed').dispatch('click');
  assert.match(host.querySelector('[role="status"]').textContent, /preview_loading/);
  assert.equal(app._lpActive, 1);
  resolve({ ok: true, json: async () => ({ title: 'Late article' }) });
  await tick();
  assert.match(host.firstChild.innerHTML, /Late article/);
  assert.equal(app._lpActive, 0);
  assert.equal(app._linkPreviewInflight.size, 0);
  assert.equal(timers.size, 0);
});

test('a queued preview expires from enqueue time and Retry immediately shows the shared pending read', async () => {
  const { app, open, host, expire, requests, timers } = preview();
  // Occupy all three scheduler slots before drawing the fourth card.
  const earlier = ['a', 'b', 'c'].map(url => app._linkPreviewData(url).catch(() => {}));
  open();
  expire(45000);
  await tick();
  expectFailure(host, 'preview_failed').dispatch('click');
  assert.match(host.querySelector('[role="status"]').textContent, /preview_loading/);
  assert.equal(requests.length, 3);
  assert.equal(app._lpQueue.length, 1);
  assert.equal(app._lpActive, 3);
  expire(120000);
  await Promise.all(earlier);
  assert.equal(requests.length, 4);
  expire(45000);
  await tick();
  const retry = expectFailure(host, 'preview_failed');
  retry.dispatch('click');
  assert.match(host.querySelector('[role="status"]').textContent, /preview_loading/);
  assert.equal(requests.length, 4);
  assert.equal(app._lpQueue.length, 0);
  expire(120000);
  await tick();
  expectFailure(host, 'preview_failed').dispatch('click');
  assert.match(host.querySelector('[role="status"]').textContent, /preview_loading/);
  assert.equal(requests.length, 5);
  expire(120000);
  await tick();
  assert.equal(app._lpActive, 0);
  assert.equal(app._linkPreviewInflight.size, 0);
  assert.equal(timers.size, 0);
});

for (const status of [200, 400, 401, 403, 404, 429, 500, 503]) {
  test('preview response ' + status + ' releases its slot and leaves the appropriate UI', async () => {
    const { app, context, open, host, timers } = preview();
    let count = 0;
    context.fetch = async () => {
      count++;
      return { status, ok: status === 200, headers: { get: () => '3' }, json: async () => ({ title: null }) };
    };
    open();
    await tick();
    if (status === 429) {
      for (let retry = 0; retry < 4; retry++) {
        assert.equal(app._lpActive, 0);
        const [run] = [...timers].find(([, ms]) => ms >= 3000 && ms < 3400);
        timers.delete(run);
        run();
        await tick();
      }
    }
    assert.equal(count, status === 429 ? 5 : 1);
    if (status >= 500) expectFailure(host, 'preview_failed');
    else assert.equal(host.firstChild, null);
    assert.equal(app._lpActive, 0);
    assert.equal(timers.size, 0);
  });
}

test('the preview queue drains after synchronous setup errors and network failures', async () => {
  const { app, context, timers } = preview();
  let requests = 0;
  context.fetch = () => {
    if (++requests === 4) throw new TypeError('setup failed');
    return Promise.reject(new TypeError('network error'));
  };
  const results = await Promise.allSettled(Array.from({ length: 9 }, (_, i) => app._linkPreviewData('url' + i)));
  assert.equal(requests, 9);
  assert.ok(results.every(r => r.status === 'rejected'));
  assert.equal(app._lpActive, 0);
  assert.equal(app._linkPreviewInflight.size, 0);
  assert.equal(timers.size, 0);
});

test('status lines default to shared muted type and spacing in both palettes', () => {
  const css = read('themes/habitat-grafit.theme.css');
  const body = css.match(/\n\[data-haven-page="app"\] \.surface-state\.surface-state \{([^}]+)\}/)[1];
  for (const declaration of ['color: var(--text-muted)', 'font-size: var(--hb-text-sm)', 'padding: 1.5rem 1rem', 'text-align: center']) {
    assert.ok(body.includes(declaration));
  }
  assert.match(read('public/css/style.css'), /\.surface-state \{[^}]*text-align: center/);
  assert.match(read('themes/habitat-grafit-light.theme.css'), /@import.*habitat-grafit.theme.css/);
});

test('the empty history skeleton follows boot row geometry and stays outside pagination', () => {
  const theme = read('themes/habitat-grafit.theme.css');
  const skeleton = theme.split('#messages[data-history="loading"]:not(:has(> [data-msg-id]))::before {')[1].split('}')[0];
  const boot = read('public/css/style-sidebar.css').split('height: 11rem;')[1].split('}')[0];
  const layers = css => css.match(/background:\s*([\s\S]*?);/)[1].trim().replace(/\s+/g, ' ');
  assert.equal(layers(skeleton).replaceAll('--hb-loading-', '--boot-').replaceAll('var(--msg-avatar)', '2.5rem')
    .replaceAll('var(--msg-gutter)', '3.5rem'), layers(boot));
  assert.match(skeleton, /pointer-events: none/);
  assert.doesNotMatch(skeleton, /animation|transition/);
  assert.match(theme, /#messages\[data-history="loading"\] ~ \.history-status \{[^}]*var\(--hb-media-plate\)[^}]*var\(--hb-on-media\)/);
});

test('history failures and completed empty lists use one decorative mark with a readable label', () => {
  const theme = read('themes/habitat-grafit.theme.css');
  const app = read('public/app.html');
  const fragment = app.slice(app.indexOf('<ul class="messages"'), app.indexOf('<button id="jump-to-bottom"'));
  const [list, status] = parseHtml(fragment);
  assert.equal(list.attrs.id, 'messages');
  assert.deepEqual(list.children, []);
  assert.equal(status.attrs.role, 'status');
  const failure = status.children.find(node => node.attrs.class.includes('history-failed'));
  assert.ok(failure.attrs.class.split(' ').includes('surface-state'));
  const [label, retry] = failure.children;
  assert.equal(label.attrs['data-i18n'], 'history.failed');
  assert.equal(retry.tag, 'button');
  assert.equal(retry.attrs.id, 'history-retry');
  assert.equal(retry.attrs['data-i18n'], 'history.retry');
  assert.match(theme, /#messages\[data-history="failed"\]:not\(:has\(> \[data-msg-id\]\)\) ~ \.history-status \{ flex: 1/);
  assert.match(theme, /#history-retry \{[^}]*min-height: 2.75rem/);
  for (const [selector, icon] of [
    ['.pinned-list', 'pin'], ['.sfp-empty', 'search'], ['.thread-empty', 'thread'], ['#media-gallery-body', 'image'],
    ['#online-users', 'members'], ['[data-habitat-no-channels]', 'hash'],
    ['[data-search-view="mentions"] #search-panel-list', 'at'], ['#media-gallery-body[data-tab="files"]', 'file'],
    ['#media-gallery-body[data-tab="audios"]', 'headphones'], ['#media-gallery-body[data-tab="videos"]', 'play'],
    ['#media-gallery-body[data-tab="links"]', 'link'],
    ['.gif-results-empty', 'play'], ['.emoji-empty', 'emoji'], ['[data-habitat-dm-empty]', 'envelope'], ['.history-failed', 'warning'],
  ]) {
    assert.ok(theme.includes(selector + ' { --hb-empty-mark: var(--hb-icon-' + icon + ')'));
    assert.ok(theme.includes('--hb-icon-' + icon + ': url('));
  }
  assert.match(theme, /\.surface-state\.media-gallery-empty[^{}]*\[data-habitat-dm-empty\] > \[role="status"\]:not\(\[data-surface\]\)[^{}]*\{\s*color: var\(--text-secondary\);\s*&::before \{[^}]*width: 2rem; height: 2rem;[^}]*mask: var\(--hb-empty-mark\)/);
});

test('short camera tiles hide the overlapping menu and exclude the enlarged camera', () => {
  const plugin = read('plugins/HabitatLayout.plugin.js');
  assert.match(plugin, /flag\(stage, 'data-habitat-short-camera', grid.height < 7\.5 \* rem\)/);
  assert.match(plugin, /\[data-habitat-short-camera\] \[data-habitat-on-camera\]:not\(\[data-habitat-focused\]\) \.voice-user-menu-btn \{ display: none/);
  assert.match(plugin, /stage.removeAttribute\('data-habitat-short-camera'\)/);
});

test('the three review notices resolve through the English locale', () => {
  const en = JSON.parse(read('public/locales/en.json'));
  for (const [module, key] of [['people','profile_unconfirmed'], ['admin-controls','invite_unconfirmed'], ['socket-events','thread_discarded']]) {
    const source = read('public/js/modules/app-' + module + '.js');
    assert.ok(source.includes("t('surface." + key + "')"));
    assert.ok(en.surface[key].length > 20);
    assert.ok(!source.includes(en.surface[key]));
  }
});

test('a failed image keeps its filename and retry, and a later load restores the image', () => {
  const { app, document, context } = surface('message-content', 'messages');
  const host = document.body;
  const img = document.createElement('img');
  img.src = 'https://example.test/uploads/family%20photo.jpg';
  img.closest = () => null;
  img.after = el => host.appendChild(el);
  img.style.removeProperty = key => delete img.style[key];
  context.location = { href: img.src };
  context.t = (key, values) => values?.name || key;
  host.appendChild(img);
  app._showMediaFailure(img);
  assert.match(host.querySelector('[role="alert"]').textContent, /family photo.jpg/);
  host.querySelector('button').dispatch('click');
  img.dispatch('load');
  assert.equal(host.querySelector('[role="alert"]'), null);
  assert.equal(img.style.display, undefined);
});

test('a stalled encrypted image ends loading and retries its encrypted fetch', async () => {
  const { app, nodes, context, document, expire } = surface('platform message-content', 'messages');
  const root = nodes.messages;
  const img = document.createElement('img');
  img.classList.add('e2e-img-pending');
  img.dataset.e2eSrc = '/uploads/photo.jpg';
  img.closest = () => null;
  img.after = el => root.appendChild(el);
  root.appendChild(img);
  app._getE2EPartner = () => ({});
  context.location = { href: 'https://example.test' };
  app._decryptE2EImages(root);
  assert.ok(img.classList.contains('e2e-img-loading'));
  expire(30000);
  await tick();
  assert.ok(!img.classList.contains('e2e-img-loading'));
  expectFailure(root, 'file_failed').dispatch('click');
  assert.ok(img.classList.contains('e2e-img-loading'));
});

test('slash GIF search replaces loading with a retry on a failed fetch', async () => {
  const { app, context, nodes, document, expire } = surface('gif-picker', 'composer');
  nodes.composer.classList.add('message-input-area');
  document.body.insertBefore = el => document.body.appendChild(el);
  const schedule = context.setTimeout;
  context.setTimeout = (fn, ms) => ms === 100 ? undefined : schedule(fn, ms);
  app._showGifSlashResults('cat');
  expire();
  await tick();
  expectFailure(document.getElementById('gif-slash-picker'), 'search_failed');
});

test('a failed search tag lookup clears the pending filter', () => {
  const { app, nodes, context } = surface('search', 'sfp-list');
  context.setTimeout = fn => fn();
  app._sfpActive = 'tag';
  let ack;
  app.socket.timeout = ms => {
    assert.equal(ms, 10000);
    return { emit(event, opts, cb) { assert.equal(event, 'search-upload-tags'); ack = cb; } };
  };
  app._sfpRenderTagList('photo');
  ack(new Error('timeout'));
  expectFailure(nodes['sfp-list'], 'tags_failed');
});

test('audit export releases the button after its page times out', async () => {
  const { app, nodes } = surface('moderation',
    'audit-log-modal audit-log-list audit-log-filter-action audit-log-filter-actor audit-log-export-btn');
  app.socket.timeout = ms => {
    assert.equal(ms, 10000);
    return { async emitWithAck(event) { assert.equal(event, 'get-audit-log'); throw new Error('timeout'); } };
  };
  const notices = [];
  app._showToast = key => notices.push(key);
  app._setupAuditLog();
  const button = nodes['audit-log-export-btn'];
  button.dispatch('click');
  assert.equal(button.disabled, true);
  await tick();
  assert.equal(button.disabled, false);
  assert.deepEqual(notices, ['modals.audit_log.load_failed']);
});

test('a failed video with preload disabled can retry without pressing the hidden player', () => {
  const { app, context, document } = surface('message-content', 'messages');
  const box = document.createElement('div');
  const name = document.createElement('span');
  name.className = 'file-name';
  name.textContent = 'Team recording.mov';
  const video = document.createElement('video');
  video.tagName = 'VIDEO';
  video.preload = 'none';
  video.src = 'https://example.test/uploads/123.mov';
  video.closest = selector => selector === '.file-attachment' ? box : null;
  video.after = el => box.appendChild(el);
  video.style.removeProperty = key => delete video.style[key];
  let loads = 0;
  video.load = () => { loads++; };
  box.append(name, video);
  context.t = (key, values) => values?.name || key;
  app._showMediaFailure(video);
  const line = box.querySelector('[role="alert"]');
  assert.match(line.textContent, /Team recording.mov/);
  assert.equal(line.querySelector('a').href, video.src);
  line.querySelector('button').dispatch('click');
  assert.equal(loads, 1);
  assert.equal(video.preload, 'metadata');
  video.dispatch('loadedmetadata');
  assert.equal(box.querySelector('[role="alert"]'), null);
});

test('a failed public address lookup releases invite rendering with its local fallback', async () => {
  const { app, expire } = surface('utilities', 'invite-codes-list');
  const run = app._fetchShareOrigin();
  expire();
  assert.equal(await run, null);
});

test('optional emoji keywords fall back to bundled words after a stalled download', async () => {
  const { app, context, expire } = surface('emoji-search', 'emoji-picker');
  context.EMOJI_SLANG = { '👌': 'okay' };
  const run = app._loadEmojiKeywords();
  expire();
  await run;
  assert.equal(app.emojiKeywords['👌'], 'okay');
});

for (const [kind, prefix] of [['Filter', 'mtf'], ['Manage', 'mtm'], ['Search', 'sfp']]) {
  test(kind + ' tag picker keeps its shown choices while typing and when throttled', () => {
    const { app, document, nodes, expire } = surface('search media-gallery', prefix + '-list ' + prefix + '-input');
    const list = nodes[prefix + '-list'];
    const input = nodes[prefix + '-input'];
    const acks = [];
    app.socket.timeout = () => ({ emit(event, opts, cb) { acks.push(cb); } });
    app._sfpActive = 'tag';
    app._mediaTagManage = { tags: [] };
    function query(q) {
      input.value = q;
      if (kind === 'Search') {
        app._sfpRenderTagList(q);
        expire(250);
      } else app['_mediaTag' + kind + 'Search'](q);
    }
    query('');
    assert.equal(list.firstChild.textContent, 'thread_list.loading');
    acks.shift()(null, { error: 'rate_limited', tags: [] });
    expectFailure(list, 'search_rate_limited');
    const row = document.createElement('button');
    row.textContent = 'photos';
    list.replaceChildren(row);
    query('p');
    query('ph');
    assert.deepEqual(list.children, [row]);
    acks[1](null, { error: 'rate_limited', tags: [] });
    acks[0](new Error('old response'));
    assert.deepEqual(list.children, [row]);
  });
}

for (const event of ['delete-channel-media', 'bulk-tag-messages']) {
  test(event + ' waits 30 seconds, reports an unknown outcome and refreshes only the list', async () => {
    const { app, nodes, requests } = surface('media-gallery', 'media-gallery-delete media-gallery-body');
    const writes = [], notices = [];
    let ack;
    app.socket.timeout = ms => ({ emit(name, data, cb) { writes.push([name, ms]); ack = cb; } });
    app._mediaGallerySelected = new Map([['file', { message_id: 9, url: '/uploads/p.jpg' }]]);
    app._mediaTagManage = { mode: 'append', tags: ['photos'] };
    app._confirm = async () => true;
    app._showToast = (...args) => notices.push(args);
    if (event === 'delete-channel-media') {
      app._bindMediaGallery();
      nodes['media-gallery-delete'].dispatch('click');
      await tick();
    } else app._mediaTagManageApply();
    ack(new Error('timeout'));
    assert.deepEqual(writes, [[event, 30000]]);
    assert.deepEqual(notices, [['surface.media_unconfirmed', 'info']]);
    assert.deepEqual(requests.map(([name, data]) => [name, data.code]), [['get-channel-media', 'room']]);
    assert.equal(nodes['media-gallery-delete'].disabled, false);
  });
}

test('audit list and export show the server refusal', async () => {
  const { app, nodes } = surface('moderation',
    'audit-log-modal audit-log-list audit-log-filter-action audit-log-filter-actor audit-log-export-btn open-audit-log-btn audit-log-load-more');
  const refusal = { error: 'Permission denied' };
  app.socket.timeout = () => ({ emit(event, opts, cb) { cb(null, refusal); }, emitWithAck: async () => refusal });
  const notices = [];
  app._showToast = message => notices.push(message);
  app._setupAuditLog();
  nodes['open-audit-log-btn'].dispatch('click');
  expectFailure(nodes['audit-log-list'], 'Permission denied');
  nodes['audit-log-export-btn'].dispatch('click');
  await tick();
  assert.deepEqual(notices, ['Permission denied']);
});

test('a populated DM snapshot retires the hidden empty pane deadline even after the last DM leaves', () => {
  const { app, document, nodes, expire } = surface('channels socket-channels', 'dm-list inbox-empty');
  const pane = nodes['inbox-empty'];
  pane.setAttribute('data-habitat-dm-empty', '');
  app._dmSnapshotState(pane);
  assert.equal(pane.firstChild.textContent, 'thread_list.loading');
  app.channels = [{ code: 'dm', is_dm: 1 }];
  app._channelsListGotResponse = true;
  const dm = document.createElement('button');
  nodes['dm-list'].replaceChildren(dm);
  app._dmSnapshotState();
  assert.equal(nodes['dm-list'].firstChild, dm);
  app._renderChannels = () => {};
  app._removeChannelLocally('dm');
  expire();
  assert.equal(pane.firstChild.textContent, 'habitat.noDM');
  const start = pane.querySelector('button');
  assert.equal(start.parentElement, pane);
  app._openGroupPicker = ({ opener, directLabel }) => {
    assert.equal(opener, start);
    assert.equal(directLabel, 'habitat.newConversation');
    app.pickerOpened = true;
  };
  start.dispatch('click');
  assert.equal(app.pickerOpened, true);
});

test('preview and forum thumbnails hide quietly while playable and posted media route to Retry', () => {
  const { app, context, document } = surface('message-content', 'messages');
  class Image {}
  class Video {}
  Object.assign(context, { HTMLImageElement: Image, HTMLVideoElement: Video });
  const failures = [];
  app._showMediaFailure = el => failures.push(el);
  app._showHeldUploadNote = () => {};
  app._setupHeldUploadNotes();
  const error = document.listeners.error[0];
  for (const cls of ['lp-image', 'forum-thumb-img', 'link-preview-gallery-img', 'lp-avatar', 'lp-video', 'chat-image', 'file-video']) {
    const video = cls.endsWith('video');
    const el = Object.assign(video ? new Video() : new Image(), {
      style: { removeProperty(k) { delete this[k]; } },
      matches: selector => selector.split(', ').includes('.' + cls),
      closest: () => null, addEventListener(type, cb) { this[type] = cb; },
    });
    error({ target: video ? { tagName: 'SOURCE', parentElement: el } : el });
    if (['lp-video', 'chat-image', 'file-video'].includes(cls)) assert.equal(failures.at(-1), el);
    else {
      assert.equal(failures.length, 0);
      assert.equal(el.style.display, 'none');
      el[video ? 'loadedmetadata' : 'load']();
      assert.equal(el.style.display, undefined);
    }
  }
});

test('the portable deadline covers a pending response body and clears after an ordinary success', async () => {
  const { app, context, timers, expire } = surface('gif-picker', 'gif-grid');
  context.fetch = async () => ({ ok: true, json: async () => ({ results: [] }) });
  assert.deepEqual((await app._gifResults('/gifs')).results, []);
  assert.equal(timers.size, 0);
  let bodyStarted = false;
  context.fetch = async (url, { signal }) => ({ ok: true, json() {
    bodyStarted = true;
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted body'))));
  } });
  const result = app._gifResults('/gifs');
  await tick();
  assert.equal(bodyStarted, true);
  expire();
  await assert.rejects(result, /aborted body/);
  assert.equal(timers.size, 0);
});

test('a failed following search page scrolls Retry into view and keeps the old results', () => {
  const { app, nodes, document, expire } = surface('search', 'search-panel search-panel-list search-panel-count');
  const list = nodes['search-panel-list'];
  const row = document.createElement('div');
  const results = [{ id: 14 }];
  list.appendChild(row);
  list._shownResults = results;
  app._searchState = {};
  const st = app._searchSetState('__public__', { query: 'mentions:me', results, open: true });
  const create = document.createElement.bind(document);
  let scrolled;
  document.createElement = tag => {
    const el = create(tag);
    el.scrollIntoView = opts => { scrolled = el; assert.equal(opts.block, 'nearest'); };
    return el;
  };
  app._requestSearch(st, 2);
  expire();
  assert.equal(list.firstChild, row);
  assert.equal(scrolled, expectFailure(list, 'search_failed').parentElement);
  const retry = scrolled;
  scrolled = null;
  app._searchRenderPanel();
  assert.equal(scrolled, null);
  assert.equal(expectFailure(list, 'search_failed').parentElement, retry);
  retry.querySelector('button').dispatch('click');
  expire();
  assert.equal(scrolled, expectFailure(list, 'search_failed').parentElement);
});

test('a preview video source error preserves the card and the player recovers on retry', () => {
  const { app, document, context } = surface('message-content', 'messages');
  const card = document.createElement('article');
  const video = document.createElement('video');
  const source = document.createElement('source');
  source.src = 'https://example.test/movie.mp4';
  source.tagName = 'SOURCE';
  video.querySelector = selector => selector === 'source' ? source : null;
  video.tagName = 'VIDEO';
  video.appendChild(source);
  card.appendChild(video);
  document.body.appendChild(card);
  video.matches = selector => selector === '.lp-video';
  video.closest = () => null;
  video.style.removeProperty = key => delete video.style[key];
  video.after = line => card.appendChild(line);
  let loads = 0;
  video.load = () => loads++;
  Object.assign(context, { HTMLVideoElement: video.constructor, HTMLImageElement: class {},
    location: { href: source.src } });
  app._setupHeldUploadNotes();
  document.listeners.error[0]({ target: source });
  document.listeners.error[0]({ target: video });
  const retry = expectFailure(card, 'file_failed');
  assert.equal(card.querySelectorAll('[role="alert"]').length, 1);
  assert.equal(retry.parentElement.classList.contains('media-failure'), true);
  assert.equal(video.style.display, 'none');
  retry.dispatch('click');
  assert.equal(loads, 1);
  video.dispatch('loadedmetadata');
  assert.equal(card.parentElement, document.body);
  assert.equal(card.firstChild, video);
  assert.equal(card.querySelector('[role="alert"]'), null);
});

test('full and delta presence agree across the status count, Users overlay and own row label', () => {
  const { app, nodes, context } = surface('socket-channels users context',
    'status-online-count online-overlay online-overlay-list');
  const handlers = new Map();
  app.socket.on = (event, fn) => handlers.set(event, fn);
  Object.assign(app, {
    user: { id: 1 }, serverSettings: {}, _nicknames: {},
    _renderOnlineUsers(users) { this._lastOnlineUsers = users; },
    _sidebarActivityHtml: () => '', _getUserColor: () => '', _escapeHtml: String, _safeColor: () => '',
    _pfpBorderMarker: () => '', _getNickname: (_, name) => name, _roleNameHtml: (_, name) => name,
    _birthdayMarkHtml: () => '', _canModerate: () => false, _hasPerm: () => false,
  });
  context.localStorage = { getItem: () => null };
  context.t = (key, options) => options ? key + ' ' + options.count : key;
  const self = { id: 1, username: 'Self', status: 'invisible', online: true };
  const other = { id: 2, username: 'Other', online: true };
  app._listenPresenceAndVoice();
  for (const visibilityMode of ['all', 'online']) {
    handlers.get('online-users')({ channelCode: 'room', visibilityMode, users: [self, other] });
    assert.equal(nodes['status-online-count'].textContent, '1');
    assert.match(nodes['online-overlay-list'].innerHTML, /online_count 1[\s\S]+Other[\s\S]+offline_count 1[\s\S]+Self/);
  }
  assert.match(app._renderUserItem(self), /aria-label="Self, app.profile.invisible"/);
  assert.match(app._renderUserItem({ ...self, online: false }), /aria-label="Self, app.profile.offline"/);
  handlers.get('online-users-delta')({ channelCode: 'room', upsert: [{ ...self, status: 'online' }] });
  assert.equal(nodes['status-online-count'].textContent, '2');
  assert.match(nodes['online-overlay-list'].innerHTML, /online_count 2/);
});

test('the touch profile Mute control reaches the touch minimum', () => {
  const css = read('themes/habitat-grafit.theme.css');
  assert.match(css, /@media \(pointer: coarse\) \{\s*[^{}]*\[data-habitat-voice-tools\] button \{ min-height: 2\.75rem;/);
});

test('an actual forum chat-image hides its thumbnail frame and restores it on load', () => {
  assert.match(read('public/js/modules/app-forum.js'), /class="chat-image forum-thumb-img"/);
  const { app, context, document } = surface('message-content', 'messages');
  class Image {}
  Object.assign(context, { HTMLImageElement: Image, HTMLVideoElement: class {} });
  const frame = { style: { removeProperty(key) { delete this[key]; } } };
  const image = Object.assign(new Image(), {
    style: { removeProperty() {} },
    matches: selector => selector.split(', ').some(x => ['.forum-thumb-img', '.chat-image'].includes(x)),
    closest: selector => selector.includes('.forum-topic-thumb') ? frame : null,
    addEventListener(type, cb) { this[type] = cb; },
  });
  app._setupHeldUploadNotes();
  let checked;
  app._showHeldUploadNote = el => { checked = el; };
  document.listeners.error[0]({ target: image });
  assert.equal(checked, image);
  assert.equal(frame.style.display, 'none');
  image.load();
  assert.equal(frame.style.display, undefined);
});

test('a held forum cover leaves its explanation on the visible topic card', async () => {
  const { app, document, context } = surface('message-content', 'messages');
  const topic = document.createElement('div');
  const frame = document.createElement('div');
  topic.appendChild(frame);
  document.body.appendChild(topic);
  frame.isConnected = true;
  frame.closest = () => null;
  const image = { src: '/uploads/cover.png', closest: selector => selector.includes('.forum-topic-thumb') ? frame : null };
  context.location = { origin: 'https://example.test', href: 'https://example.test/app.html' };
  context.fetch = async () => ({ ok: true, json: async () => ({ state: 'processing' }) });
  await app._showHeldUploadNote(image);
  assert.equal(frame.parentElement, null);
  assert.match(topic.textContent, /upload_held_processing_this/);
});
