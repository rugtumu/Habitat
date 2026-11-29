'use strict';

// What the page downloads before it can draw: the English base must not hold
// up a complete catalog, and the socket client is the minified build.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const I18N_SOURCE = fs.readFileSync(path.join(ROOT, 'public/js/i18n.js'), 'utf8');

function keys(value, prefix = '', result = new Set()) {
  for (const [key, child] of Object.entries(value)) {
    const full = prefix ? `${prefix}.${key}` : key;
    if (child && typeof child === 'object' && !Array.isArray(child)) keys(child, full, result);
    else result.add(full);
  }
  return result;
}

function deferred() {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
}

const json = value => ({ ok: true, status: 200, json: async () => value });
const tick = () => new Promise(resolve => setImmediate(resolve));

// Each locale request waits until the test answers it.
function startI18n({ locale, readyState = 'complete' }) {
  const requests = [];
  const answers = new Map();
  const events = [];
  const windowListeners = new Map();
  const document = {
    readyState,
    documentElement: { lang: '' },
    querySelectorAll: () => [],
    addEventListener: () => {},
    dispatchEvent: event => { events.push(event.type); return true; },
  };
  const window = {
    document,
    location: { reload() {} },
    addEventListener: (type, listener) => windowListeners.set(type, listener),
  };
  const fetch = url => {
    requests.push(url);
    if (!answers.has(url)) answers.set(url, deferred());
    return answers.get(url).promise;
  };
  vm.runInNewContext(I18N_SOURCE, {
    window, document, fetch, AbortController, console, setTimeout, clearTimeout,
    navigator: { language: 'en-US', languages: ['en-US'] },
    localStorage: { getItem: key => key === 'haven_locale' ? locale : null, setItem() {} },
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
  });
  let ready = false;
  window.i18n.init().then(() => { ready = true; });
  const answer = (url, value) => {
    if (!answers.has(url)) answers.set(url, deferred());
    answers.get(url).resolve(json(value));
  };
  return { i18n: window.i18n, document, requests, answer, events, windowListeners, get ready() { return ready; } };
}

test('Turkish starts without waiting for English, which still fills a missing key later', async () => {
  const env = startI18n({ locale: 'tr' });
  await tick();
  assert.deepEqual(env.requests, ['/locales/tr.json']);
  env.answer('/locales/tr.json', { greeting: 'Merhaba' });
  await tick(); await tick();
  assert.equal(env.ready, true, 'init() resolved with English still outstanding');
  assert.equal(env.i18n.t('greeting'), 'Merhaba');
  assert.deepEqual(env.requests, ['/locales/tr.json', '/locales/en.json'], 'English follows in the background');

  assert.equal(env.i18n.t('only.english'), 'only.english');
  env.answer('/locales/en.json', { greeting: 'Hello', only: { english: 'Only in English' } });
  await tick(); await tick();
  assert.equal(env.i18n.t('greeting'), 'Merhaba');
  assert.equal(env.i18n.t('only.english'), 'Only in English');
  assert.deepEqual(env.events, ['haven:localechange'], 'text drawn with a raw key is redrawn once');
});

test('the background English request waits for the page to finish loading', async () => {
  const env = startI18n({ locale: 'tr', readyState: 'loading' });
  env.answer('/locales/tr.json', { greeting: 'Merhaba' });
  await tick(); await tick();
  assert.deepEqual(env.requests, ['/locales/tr.json']);
  env.document.readyState = 'complete';
  env.windowListeners.get('load')();
  assert.deepEqual(env.requests, ['/locales/tr.json', '/locales/en.json']);
});

test('an incomplete locale fetches English side by side and waits for it', async () => {
  const env = startI18n({ locale: 'fr' });
  await tick();
  assert.deepEqual(env.requests.sort(), ['/locales/en.json', '/locales/fr.json']);
  env.answer('/locales/fr.json', { greeting: 'Bonjour' });
  await tick(); await tick();
  assert.equal(env.ready, false, 'French alone is not enough to start');
  env.answer('/locales/en.json', { greeting: 'Hello', only: { english: 'Only in English' } });
  await tick(); await tick();
  assert.equal(env.ready, true);
  assert.equal(env.i18n.t('greeting'), 'Bonjour');
  assert.equal(env.i18n.t('only.english'), 'Only in English');
  assert.equal(env.requests.length, 2);
});

test('the Turkish catalog carries every English key, which is what lets it skip the wait', () => {
  const english = keys(JSON.parse(fs.readFileSync(path.join(ROOT, 'public/locales/en.json'), 'utf8')));
  const turkish = keys(JSON.parse(fs.readFileSync(path.join(ROOT, 'public/locales/tr.json'), 'utf8')));
  const missing = [...english].filter(key => !turkish.has(key));
  assert.deepEqual(missing, [], 'add these to tr.json or drop tr from COMPLETE in i18n.js');
  assert.match(I18N_SOURCE, /const COMPLETE = \['tr'\];/);
});

test('the app loads the minified socket.io client from the path the server answers', () => {
  const html = fs.readFileSync(path.join(ROOT, 'public/app.html'), 'utf8');
  assert.match(html, /<script src="\/socket\.io\/socket\.io\.min\.js"><\/script>/);
  assert.doesNotMatch(html, /\/socket\.io\/socket\.io\.js"/);
  // socket.io serves its client-dist files for this pattern unless serveClient is off.
  const { Server } = require('socket.io');
  const io = new Server();
  assert.equal(io.clientPathRegex.test('/socket.io/socket.io.min.js'), true);
  assert.equal(fs.existsSync(path.join(ROOT, 'node_modules/socket.io/client-dist/socket.io.min.js')), true);
  assert.doesNotMatch(fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8'), /serveClient\s*:\s*false/);
});
