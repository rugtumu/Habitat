'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { EventEmitter } = require('node:events');

const ROOT = path.join(__dirname, '..');
const FILE = 'HabitatLayout.plugin.js';
const source = fs.readFileSync(path.join(ROOT, 'plugins', FILE), 'utf8');
const HabitatLayout = require('../plugins/HabitatLayout.plugin.js');
let presence, utilities;
test.before(async () => {
  presence = (await import('../public/js/modules/app-users.js')).default;
  utilities = (await import('../public/js/modules/app-utilities.js')).default;
});

// ── A DOM just large enough for the plugin ─────────────────
class FakeTarget {
  constructor() { this.listeners = new Map(); this.captured = new Set(); this.captureListeners = new WeakSet(); }
  addEventListener(type, listener, options) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(listener);
    if (options === true || options?.capture) { this.captured.add(type); this.captureListeners.add(listener); }
  }
  removeEventListener(type, listener) { this.listeners.get(type)?.delete(listener); }
  listenerCount() { return [...this.listeners.values()].reduce((sum, set) => sum + set.size, 0); }
  fire(type, init = {}) {
    const event = { type, target: this, currentTarget: this, stopped: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; }, stopImmediatePropagation() { this.immediate = true; }, ...init };
    const listeners = [...(this.listeners.get(type) || [])];
    listeners.sort((a, b) => Number(this.captureListeners.has(b)) - Number(this.captureListeners.has(a)));
    for (const listener of listeners) {
      listener.call(this, event);
      if (event.immediate) break;
    }
    return event;
  }
}

class FakeStyle {
  constructor() { this.values = new Map(); }
  setProperty(property, value, priority = '') { this.values.set(property, { value, priority }); }
  removeProperty(property) { this.values.delete(property); }
  getPropertyValue(property) { return this.values.get(property)?.value || ''; }
  getPropertyPriority(property) { return this.values.get(property)?.priority || ''; }
  get display() { return this.getPropertyValue('display'); }
  set display(value) { this.setProperty('display', value); }
  get width() { return this.getPropertyValue('width'); }
  set width(value) { this.setProperty('width', value); }
}

// Records what the plugin watches, and lets a test deliver a change by hand.
class FakeMutationObserver {
  constructor(callback) { this.callback = callback; this.targets = new Set(); }
  observe(target) { this.targets.add(target); FakeMutationObserver.live.add(this); }
  disconnect() { FakeMutationObserver.live.delete(this); this.targets.clear(); }
  takeRecords() { return []; }
  static notify(target, records = []) {
    for (const observer of [...FakeMutationObserver.live]) if (observer.targets.has(target)) observer.callback(records);
  }
}
FakeMutationObserver.live = new Set();

function parseCompound(selector) {
  const out = { tag: null, id: null, classes: [], attrs: [] };
  let rest = selector.trim();
  const tag = rest.match(/^[a-zA-Z][\w-]*/);
  if (tag) { out.tag = tag[0].toLowerCase(); rest = rest.slice(tag[0].length); }
  const part = /^(?:#([\w-]+)|\.([\w-]+)|\[([\w-]+)(?:="([^"]*)")?\])/;
  while (rest) {
    const hit = rest.match(part);
    if (!hit) throw new Error(`Unsupported selector in test DOM: ${selector}`);
    if (hit[1]) out.id = hit[1]; else if (hit[2]) out.classes.push(hit[2]); else out.attrs.push([hit[3], hit[4]]);
    rest = rest.slice(hit[0].length);
  }
  return out;
}

class FakeElement extends FakeTarget {
  constructor(tag, doc) {
    super();
    this.tagName = tag.toLowerCase();
    this.ownerDocument = doc;
    this.parentNode = null;
    this.children = [];
    this.attributes = new Map();
    this.style = new FakeStyle();
    this.textContent = '';
    this.value = '';
    this.clientWidth = 0;
    this.clientHeight = 0;
  }
  get parentElement() { return this.parentNode; }
  get form() { return this.closest('form'); }
  get options() { return this.querySelectorAll('option'); }
  get value() {
    return this.getAttribute('type') === 'checkbox' ? this.getAttribute('value') ?? 'on' : this._value;
  }
  set value(value) {
    if (this.getAttribute('type') === 'checkbox') this.attributes.set('value', value);
    else this._value = value;
  }
  reset() {
    for (const input of this.querySelectorAll('input, select')) {
      if (input.matches('input[type="checkbox"]')) input.checked = input.hasAttribute('checked');
      else input.value = input.getAttribute('value') || '';
    }
  }
  dispatchEvent(event) { this.fire(event.type); }
  replaceChildren(...children) {
    for (const node of [...this.children]) node.remove();
    for (const node of children) this.appendChild(node);
  }
  get nextSibling() {
    if (!this.parentNode) return null;
    return this.parentNode.children[this.parentNode.children.indexOf(this) + 1] || null;
  }
  get nextElementSibling() { return this.nextSibling; }
  get previousElementSibling() { return this.parentNode?.children[this.parentNode.children.indexOf(this) - 1] || null; }
  get firstElementChild() { return this.children[0] || null; }
  cloneNode(deep) {
    const copy = el(this.ownerDocument, this.tagName, Object.fromEntries(this.attributes));
    copy.textContent = this.textContent;
    if (deep) for (const child of this.children) copy.appendChild(child.cloneNode(true));
    return copy;
  }
  isEqualNode(other) {
    return this.tagName === other.tagName && this.textContent === other.textContent
      && this.attributes.size === other.attributes.size
      && [...this.attributes].every(([key, value]) => other.getAttribute(key) === value)
      && this.children.length === other.children.length && this.children.every((node, i) => node.isEqualNode(other.children[i]));
  }
  get id() { return this.getAttribute('id') || ''; }
  // data-user-id reads as dataset.userId, as in a browser.
  get dataset() {
    return new Proxy({}, { get: (_, key) => this.attributes.get(`data-${String(key).replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`) });
  }
  get hidden() { return this.attributes.has('hidden'); }
  set hidden(value) { if (value) this.attributes.set('hidden', ''); else this.attributes.delete('hidden'); }
  get title() { return this.attributes.get('title') || ''; }
  set title(value) { this.setAttribute('title', value); }
  setAttribute(name, value) {
    this.attributes.set(name, String(value));
    if (name === 'value') this.value = String(value);
    if (name === 'tabindex') this.tabIndex = Number(value);
  }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  hasAttribute(name) { return this.attributes.has(name); }
  removeAttribute(name) { this.attributes.delete(name); }
  insertBefore(node, reference) {
    if (reference && reference.parentNode !== this) throw new Error('Invalid insertion reference');
    node.remove();
    const index = reference ? this.children.indexOf(reference) : this.children.length;
    this.children.splice(index, 0, node);
    node.parentNode = this;
    return node;
  }
  appendChild(node) { return this.insertBefore(node, null); }
  prepend(...nodes) { for (const node of nodes.reverse()) this.insertBefore(node, this.firstElementChild || null); }
  before(node) { this.parentNode.insertBefore(node, this); }
  toggleAttribute(name, on) { if (on) this.setAttribute(name, ''); else this.removeAttribute(name); }
  remove() {
    if (!this.parentNode) return;
    this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1);
    this.parentNode = null;
  }
  contains(node) {
    for (let current = node; current; current = current.parentNode) if (current === this) return true;
    return false;
  }
  focus() { this.ownerDocument.activeElement = this; }
  click() { this.fire('click'); }
  async requestFullscreen() {
    this.ownerDocument.fullscreenElement = this;
    this.ownerDocument.fire('fullscreenchange');
  }
  getClientRects() { return this.hidden || this.style.display === 'none' ? [] : [{}]; }
  getBoundingClientRect() { return { top: 0, right: 40, width: 40, height: 40 }; }
  matches(selector) {
    return selector.split(',').some((single) => {
      const want = parseCompound(single);
      if (want.tag && want.tag !== this.tagName) return false;
      if (want.id && want.id !== this.getAttribute('id')) return false;
      const classes = (this.getAttribute('class') || '').split(/\s+/);
      if (!want.classes.every((name) => classes.includes(name))) return false;
      return want.attrs.every(([name, value]) => this.hasAttribute(name)
        && (value === undefined || this.getAttribute(name) === value));
    });
  }
  closest(selector) {
    for (let current = this; current; current = current.parentNode) {
      if (current.matches?.(selector)) return current;
    }
    return null;
  }
  descendants() { return this.children.flatMap((child) => [child, ...child.descendants()]); }
  querySelectorAll(selector) {
    const found = new Set();
    for (const single of selector.split(',').map((s) => s.trim())) {
      const scoped = single.match(/^:scope\s*>\s*(.+)$/);
      if (scoped) {
        for (const node of this.children) if (node.matches(scoped[1])) found.add(node);
        continue;
      }
      // "a b": b anywhere under a. Spaces inside [title="..."] are not combinators.
      const steps = single.split(/\s+(?![^[]*\])/);
      const last = steps.pop();
      for (const node of this.descendants()) {
        if (!node.matches(last)) continue;
        let anchor = node.parentNode;
        const inside = [...steps].reverse().every((step) => {
          while (anchor && !anchor.matches?.(step)) anchor = anchor.parentNode;
          const hit = !!anchor;
          anchor = anchor?.parentNode;
          return hit;
        });
        if (inside) found.add(node);
      }
    }
    return selector.includes(',') ? this.descendants().filter(node => found.has(node)) : [...found];
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}

class FakeDocument extends FakeTarget {
  constructor() {
    super();
    this.documentElement = new FakeElement('html', this);
    this.documentElement.lang = 'en';
    this.body = new FakeElement('body', this);
    this.body.classList = { contains: name => this.body.matches('.' + name) };
    this.documentElement.appendChild(this.body);
    this.activeElement = null;
  }
  createElement(tag) {
    const node = new FakeElement(tag, this);
    if (tag === 'dialog') {
      node.showModal = () => node.setAttribute('open', '');
      node.close = () => node.removeAttribute('open');
    }
    return node;
  }
  createElementNS(namespace, tag) { return new FakeElement(tag, this); }
  async exitFullscreen() {
    this.fullscreenElement = null;
    this.fire('fullscreenchange');
  }
  querySelectorAll(selector) { return this.documentElement.querySelectorAll(selector); }
  querySelector(selector) { return this.documentElement.querySelector(selector); }
  getElementById(id) { return this.querySelector(`#${id}`); }
}

class FakeMedia extends FakeTarget {
  constructor(matches) { super(); this.matches = matches; }
  set(matches) { this.matches = matches; this.fire('change'); }
}

function el(doc, tag, attributes = {}, children = []) {
  const node = doc.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  for (const child of children) node.appendChild(child);
  return node;
}

function region(doc, name, children = [], tag = 'div') {
  return el(doc, tag, { 'data-haven-region': name }, children);
}

// The parts of app.html the layout touches, in their native order.
function buildApp({ desktop = true, phone = false, lang = 'en', layoutOn = '1', foldSetting = null } = {}) {
  const doc = new FakeDocument();
  doc.documentElement.lang = lang;
  const button = (id, title) => el(doc, 'button', title ? { id, title } : { id });
  const account = region(doc, 'account', [
    el(doc, 'button', { id: 'user-bar-avatar' }),
    el(doc, 'div', { class: 'user-names' }, [el(doc, 'span', { id: 'current-user' })]),
    button('user-status-btn', 'Set status'),
    button('mentions-btn', 'Mentions and replies'),
    button('rename-btn', 'Change display name'),
    button('logout-btn', 'Logout')
  ]);
  const header = el(doc, 'div', { id: 'sidebar-header' }, [el(doc, 'div', { id: 'brand' }), account]);
  const input = (id, type = 'text', attrs = {}) => el(doc, 'input', { id, type, ...attrs });
  const row = (id, children) => el(doc, 'div', id ? { id } : {}, children);
  const switchRow = (name, title = '') => el(doc, 'label', {
    class: 'checkbox-row', title, ...(name === 'add-all' ? { id: 'new-channel-add-all-row' } : {})
  }, [input('new-channel-' + name, 'checkbox'), el(doc, 'span')]);
  const join = region(doc, 'join-channel', [el(doc, 'h5'), row('join-section-body', [
    row(null, [input('channel-code-input'), button('join-channel-btn')])
  ])]);
  const create = region(doc, 'create-channel', [el(doc, 'h5'), row('create-section-body', [
    row('new-channel-template-row', [el(doc, 'select', { id: 'new-channel-template' }), button('new-channel-template-del')]),
    row(null, [input('new-channel-name'), button('create-channel-btn')]),
    switchRow('private'), switchRow('temporary', 'Auto-deletes when empty'), switchRow('add-all'),
    el(doc, 'details', { id: 'new-channel-more' }, [
      el(doc, 'summary'), input('new-channel-topic'), switchRow('readonly'),
      el(doc, 'label', { class: 'checkbox-row' }, [el(doc, 'select', { id: 'new-channel-slowmode' }, [el(doc, 'option', { value: '0' })])]),
      switchRow('text'), switchRow('media'), switchRow('voice'), el(doc, 'small')
    ]),
    row('temp-channel-duration-row', [input('new-channel-duration', 'number', { value: '24' })])
  ])]);
  const channels = region(doc, 'channels', [el(doc, 'h5', { id: 'channels-toggle' }), el(doc, 'div', { id: 'channel-list' })]);
  channels.setAttribute('id', 'channels-pane');
  const badge = el(doc, 'span', { id: 'dm-unread-badge' });
  const dms = region(doc, 'direct-messages', [badge, el(doc, 'div', { id: 'dm-list' })]);
  dms.setAttribute('id', 'dm-pane');
  const split = el(doc, 'div', { id: 'sidebar-split' }, [channels, el(doc, 'div', { class: 'sidebar-split-handle' }), dms]);
  const content = region(doc, 'sidebar-content', [el(doc, 'div', { id: 'mobile-servers-row' }, [button('mobile-srv-add-btn')]), join, create, split]);
  const rail = region(doc, 'server-rail', [button('home-server', 'This Server'), region(doc, 'server-list'),
    button('add-server-btn', 'Add Server'), button('manage-servers-btn', 'Manage Servers'), button('sync-servers-btn', 'Sync Server List')]);
  const actions = region(doc, 'sidebar-actions', [
    button('theme-popup-toggle', 'Theme'),
    el(doc, 'span'),
    button('voice-mute-btn', 'Mute'),
    button('voice-deafen-btn', 'Deafen')
  ]);
  // Haven draws the voice bar only during a call; outside one it is hidden and empty.
  const voiceBar = el(doc, 'div', { id: 'voice-bar' });
  voiceBar.style.display = 'none';
  const themes = el(doc, 'div', { id: 'theme-popup' });
  themes.style.display = 'none';
  const footer = region(doc, 'sidebar-footer', [themes, voiceBar, actions]);
  const navigation = region(doc, 'navigation-sidebar', [header, content, footer], 'aside');
  const voiceControls = region(doc, 'voice-controls', [button('voice-leave-sidebar-btn', 'Disconnect')]);
  voiceControls.style.setProperty('position', 'absolute');
  const context = region(doc, 'context-sidebar', [
    region(doc, 'voice-roster'),
    region(doc, 'member-list'),
    region(doc, 'voice-settings'),
    voiceControls,
    el(doc, 'div', { id: 'settings-panel' }, [button('open-settings-btn', 'Settings')])
  ], 'aside');
  doc.body.appendChild(el(doc, 'div', { id: 'app' }, [rail, navigation, region(doc, 'main'), context]));
  // The member's own "fold the message box buttons" setting, when the test wants one.
  if (foldSetting !== null) {
    const setting = el(doc, 'input', { id: 'compact-composer', type: 'checkbox' });
    setting.checked = foldSetting;
    doc.body.appendChild(setting);
  }

  const media = new FakeMedia(desktop);
  const phoneMedia = new FakeMedia(phone);
  const composerRefreshes = [];
  const data = new Map([['HabitatLayout/layoutOn', layoutOn]]);
  const styles = new Set();
  const api = {
    DOM: {
      addStyle(id) { styles.add(id); },
      removeStyle(id) { styles.delete(id); },
      query(selector) { return doc.querySelector(selector); }
    },
    Data: {
      load(plugin, key, fallback) { return data.get(`${plugin}/${key}`) ?? fallback; },
      save(plugin, key, value) { data.set(`${plugin}/${key}`, value); }
    },
    Layout: {
      owner: null,
      acquire(owner) {
        if (this.owner && this.owner !== owner) return false;
        this.owner = owner;
        return true;
      },
      release(owner) { if (this.owner === owner) this.owner = null; }
    }
  };
  globalThis.document = doc;
  globalThis.window = Object.assign(new FakeTarget(), {
    innerWidth: phone ? 375 : 1440, innerHeight: 900,
    t: key => key,
    matchMedia(query) { return /max-width:\s*768px/.test(query) ? phoneMedia : media; },
    app: {
      _statusDotClass: presence._statusDotClass, _channelPresence: presence._channelPresence,
      _dmPartnerPresence: presence._dmPartnerPresence, _ownPresence: presence._ownPresence,
      _memberById: utilities._memberById,
      _applyComposerButtons() { composerRefreshes.push(doc.documentElement.hasAttribute('data-compact-composer')); }
    }
  });
  globalThis.HavenApi = api;
  globalThis.MutationObserver = FakeMutationObserver;
  globalThis.CSS = { escape: value => String(value) }; // fixtures use plain channel codes
  const frames = new Map();
  let nextFrame = 0;
  globalThis.requestAnimationFrame = fn => { frames.set(++nextFrame, fn); return nextFrame; };
  globalThis.cancelAnimationFrame = id => frames.delete(id);
  doc.frames = frames;
  doc.flushFrames = () => {
    const batch = [...frames.values()];
    frames.clear();
    batch.forEach(fn => fn());
  };
  // Nothing is laid out here; a test that measures the call stage supplies its own.
  globalThis.getComputedStyle = () => ({});
  const call = (on) => {
    voiceBar.style.display = on ? 'flex' : 'none';
    if (on && !voiceBar.children.length) voiceBar.appendChild(el(doc, 'div', { id: 'voice-bar-top' }));
    if (!on) for (const child of [...voiceBar.children]) child.remove();
    FakeMutationObserver.notify(voiceBar);
  };
  return { doc, rail, split, dms, badge, media, phoneMedia, composerRefreshes, voiceBar, call, data, styles, api, account, header, footer, actions, join, create, channels, context, voiceControls };
}

function snapshot(node) {
  const attributes = [...node.attributes].map(([name, value]) => `${name}=${value}`).sort().join(' ');
  return `<${node.tagName} ${attributes}>${node.children.map(snapshot).join('')}</${node.tagName}>`;
}

function habitatMarks(doc) {
  return doc.documentElement.descendants()
    .concat(doc.documentElement)
    .flatMap((node) => [...node.attributes.keys()].filter((name) => name.startsWith('data-habitat-')));
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

test.afterEach(() => {
  delete globalThis.document;
  delete globalThis.getComputedStyle;
  delete globalThis.window;
  delete globalThis.HavenApi;
  delete globalThis.MutationObserver;
  delete globalThis.CSS;
  delete globalThis.requestAnimationFrame;
  delete globalThis.cancelAnimationFrame;
  FakeMutationObserver.live.clear();
});

// ── Tests ──────────────────────────────────────────────────
test('the custom status editor saves one counted draft, cancels cleanly and restores the picker', async () => {
  const { doc, account } = buildApp();
  const picker = el(doc, 'div', { id: 'status-picker' });
  const label = el(doc, 'span', { id: 'status-custom-label' });
  const row = el(doc, 'button', { class: 'status-set-custom', 'aria-controls': 'status-text-input' }, [label]);
  const field = el(doc, 'div', { class: 'status-text-row' });
  picker.appendChild(row);
  picker.appendChild(field);
  account.appendChild(picker);
  const statusButton = doc.getElementById('user-status-btn') || account.appendChild(el(doc, 'button', { id: 'user-status-btn' }));
  const old = snapshot(picker);
  const saved = [];
  const create = doc.createElement.bind(doc);
  doc.createElement = tag => {
    const node = create(tag);
    if (tag === 'dialog') {
      node.showModal = () => node.setAttribute('open', '');
      node.close = () => node.removeAttribute('open');
    }
    if (tag === 'input') Object.defineProperty(node, 'maxLength', { get: () => Number(node.getAttribute('maxlength')) });
    return node;
  };
  Object.assign(window.app, { userStatus: 'away', userStatusText: '🎨', _manualStatusOverride: true,
    _savePresence: (...args) => saved.push(args), _chooseEmoji: async () => '🍃' });
  const layout = new HabitatLayout();
  layout.start();
  assert.ok(field.hidden && label.hidden);
  row.click();
  const input = doc.getElementById('habitat-status-draft');
  const form = doc.querySelector('dialog form');
  Object.defineProperty(form, 'isConnected', { get: () => doc.body.contains(form) });
  const count = doc.getElementById('habitat-status-count');
  const select = doc.getElementById('habitat-status-presence');
  assert.equal(doc.activeElement, input);
  assert.equal(count.textContent, '2/128');
  assert.deepEqual(select.options.map(option => option.getAttribute('value')), ['online', 'away', 'dnd', 'invisible']);
  assert.equal(select.value, 'away');
  input.selectionStart = input.selectionEnd = 2;
  input.setRangeText = (text, start, end) => { input.value = input.value.slice(0, start) + text + input.value.slice(end); };
  doc.querySelector('.habitat-status-field button').click();
  await Promise.resolve();
  assert.equal(input.value, '🎨🍃');
  assert.equal(count.textContent, '4/128');
  input.value = 'x'.repeat(127);
  input.selectionStart = input.selectionEnd = 127;
  doc.querySelector('.habitat-status-field button').click();
  await Promise.resolve();
  assert.equal(input.value.length, 127);
  input.value = '  Reading ';
  input.fire('input');
  select.value = 'dnd';
  form.fire('submit');
  assert.deepEqual(saved, [['dnd', 'Reading']]);
  assert.equal(doc.activeElement, statusButton);
  window.app._pendingStatus = { status: 'invisible', statusText: 'Queued' };
  row.click();
  assert.equal(doc.getElementById('habitat-status-draft').value, 'Queued');
  assert.equal(doc.getElementById('habitat-status-presence').value, 'invisible');
  doc.querySelector('dialog .btn-secondary').click();
  assert.equal(saved.length, 1);
  row.click();
  window.fire('keydown', { key: 'Escape' });
  assert.equal(doc.querySelector('dialog'), null);
  row.click();
  layout.stop();
  assert.equal(doc.querySelector('dialog'), null);
  assert.equal(snapshot(picker), old);
});

function statusEditorApp() {
  const app = buildApp();
  const { doc, account } = app;
  const picker = el(doc, 'div', { id: 'status-picker' });
  const row = el(doc, 'button', { class: 'status-set-custom' }, [el(doc, 'span', { id: 'status-custom-label' })]);
  picker.appendChild(row);
  picker.appendChild(el(doc, 'div', { class: 'status-text-row' }));
  account.appendChild(picker);
  if (!doc.getElementById('user-status-btn')) account.appendChild(el(doc, 'button', { id: 'user-status-btn' }));
  const create = doc.createElement.bind(doc);
  doc.createElement = tag => {
    const node = create(tag);
    if (tag === 'dialog') {
      node.showModal = () => node.setAttribute('open', '');
      node.close = () => node.removeAttribute('open');
    }
    if (tag === 'input') {
      Object.defineProperty(node, 'maxLength', { get: () => Number(node.getAttribute('maxlength')) });
      node.setSelectionRange = (start, end) => { node.selectionStart = start; node.selectionEnd = end; };
    }
    return node;
  };
  return { ...app, row };
}

test('the status editor does not turn automatic Away into a chosen one', () => {
  const { doc, row } = statusEditorApp();
  const saved = [];
  Object.assign(window.app, { userStatus: 'away', userStatusText: '', _manualStatusOverride: false,
    _savePresence: (...args) => saved.push(args) });
  const layout = new HabitatLayout();
  layout.start();
  row.click();
  // Idle detection set Away; the editor offers Online and a text-only save keeps auto-return working.
  assert.equal(doc.getElementById('habitat-status-presence').value, 'online');
  doc.getElementById('habitat-status-draft').value = 'Lunch';
  doc.querySelector('dialog form').fire('submit');
  assert.deepEqual(saved, [['online', 'Lunch']]);
  // A member who chose Away keeps it.
  window.app._manualStatusOverride = true;
  row.click();
  assert.equal(doc.getElementById('habitat-status-presence').value, 'away');
  layout.stop();
});

test('crossing 900px keeps an open status draft and the shortcut guide', () => {
  const { doc, row, media } = statusEditorApp();
  const settings = el(doc, 'section', { id: 'section-layout' });
  doc.body.appendChild(settings);
  const saved = [];
  Object.assign(window.app, { userStatus: 'online', userStatusText: 'Old', _manualStatusOverride: false,
    _savePresence: (...args) => saved.push(args) });
  const layout = new HabitatLayout();
  layout.start();
  row.click();
  const input = doc.getElementById('habitat-status-draft');
  input.value = 'Half typed';
  input.selectionStart = input.selectionEnd = 4;
  doc.getElementById('habitat-status-presence').value = 'dnd';
  media.set(false);
  assert.equal(doc.documentElement.getAttribute('data-habitat-layout'), 'compact');
  assert.equal(doc.querySelectorAll('dialog').length, 1);
  const again = doc.getElementById('habitat-status-draft');
  assert.notEqual(again, input);
  assert.equal(again.value, 'Half typed');
  assert.equal(again.selectionStart, 4);
  assert.equal(doc.getElementById('habitat-status-presence').value, 'dnd');
  assert.equal(doc.activeElement, again);
  doc.querySelector('dialog form').fire('submit');
  assert.deepEqual(saved, [['dnd', 'Half typed']]);
  // The guide reopens and its close returns focus to the rebuilt Settings button.
  window.navigator = { platform: 'MacIntel' };
  settings.querySelector('[data-i18n="habitat.shortcutsTitle"]').click();
  media.set(true);
  assert.equal(doc.querySelector('dialog')?.getAttribute('data-habitat-personal'), 'shortcuts');
  const help = settings.querySelector('[data-i18n="habitat.shortcutsTitle"]');
  doc.querySelector('dialog .btn-secondary').click();
  assert.equal(doc.activeElement, help);
  // Turning the layout off still closes the dialog for good.
  row.click();
  layout.stop();
  assert.equal(doc.querySelector('dialog'), null);
});

test('Settings opens grouped shortcut rows with platform key caps and regains focus on Escape', () => {
  const { doc } = buildApp();
  const settings = el(doc, 'section', { id: 'section-layout' });
  doc.body.appendChild(settings);
  const create = doc.createElement.bind(doc);
  doc.createElement = tag => {
    const node = create(tag);
    if (tag === 'dialog') {
      node.showModal = () => node.setAttribute('open', '');
      node.close = () => node.removeAttribute('open');
    }
    return node;
  };
  const layout = new HabitatLayout();
  layout.start();
  const help = settings.querySelector('[data-i18n="habitat.shortcutsTitle"]');
  for (const [platform, modifier] of [['MacIntel', 'Cmd'], ['Win32', 'Ctrl']]) {
    window.navigator = { platform };
    help.click();
    const body = doc.querySelector('.habitat-personal-body');
    assert.equal(doc.activeElement, body);
    assert.deepEqual(body.querySelectorAll('h3').map(h => h.textContent), ['Navigation', 'With a message focused']);
    const chords = body.querySelectorAll('dd').map(dd => dd.children.map(cap => cap.textContent).join(' '));
    assert.deepEqual(chords, [modifier + ' K', modifier + ' F', 'Alt ↑ / ↓', 'Alt Shift ↑ / ↓', 'Shift Esc',
      'Esc', '↑ / ↓', 'Enter', 'E', 'R', 'Delete', 'Esc']);
    assert.ok(window.fire('keydown', { key: 'Escape' }).immediate);
    assert.equal(doc.activeElement, help);
  }
  // Chrome on Windows keeps Shift+Esc for its task manager, so the guide leaves that row out.
  window.navigator = { platform: 'Win32', userAgent: 'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/131.0 Safari/537.36' };
  help.click();
  const rows = doc.querySelectorAll('.habitat-personal-body dd').map(dd => dd.children.map(cap => cap.textContent).join(' '));
  assert.ok(!rows.includes('Shift Esc'));
  assert.equal(rows.length, 11);
  window.navigator = { platform: 'MacIntel', userAgent: 'Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/131.0 Safari/537.36' };
  window.fire('keydown', { key: 'Escape' });
  help.click();
  assert.ok(doc.querySelectorAll('.habitat-personal-body dd').some(dd => dd.textContent === 'ShiftEsc'
    || dd.children.map(cap => cap.textContent).join(' ') === 'Shift Esc'));
  window.fire('keydown', { key: 'Escape' });
  layout.stop();
  assert.equal(settings.children.length, 0);
});

test('the Layout picker can list and drive the Habitat layout', () => {
  assert.match(FILE, /Layout\.plugin\.js$/);
  assert.match(source, /@name Habitat Layout/);
  assert.equal(typeof HabitatLayout.prototype._engage, 'function');
  assert.equal(typeof HabitatLayout.prototype._disengage, 'function');
  assert.match(source, /Layout\.acquire\('HabitatLayout'\)/);
  assert.match(source, /Data\.save\('HabitatLayout', 'layoutOn', '1'\)/);
  assert.match(source, /Data\.save\('HabitatLayout', 'layoutOn', '0'\)/);
});

test('thread options keep their native actions and disengaging restores the complete header', () => {
  const { doc } = buildApp();
  const control = id => el(doc, 'button', { id: 'thread-panel-' + id, title: id });
  const select = control('select'), pip = control('pip'), close = control('close');
  select.style.display = 'none';
  const title = el(doc, 'span', { id: 'thread-panel-title' });
  const preview = el(doc, 'div', { id: 'thread-parent-preview' });
  const top = el(doc, 'div', { class: 'thread-panel-header-top' }, [title, select, pip, close]);
  const header = el(doc, 'div', { class: 'thread-panel-header' }, [top, preview]);
  doc.body.appendChild(header);
  const before = snapshot(header);
  const layout = new HabitatLayout();
  layout.start();
  const more = doc.getElementById('habitat-thread-more');
  more.click();
  assert.equal(doc.activeElement, pip);
  assert.equal(select.parentNode, pip.parentNode);
  assert.equal(select.style.display, 'none');
  assert.equal(preview.nextSibling, title);
  doc.fire('keydown', { key: 'Escape' });
  assert.equal(doc.activeElement, more);
  assert.equal(more.getAttribute('aria-expanded'), 'false');
  layout.stop();
  assert.equal(snapshot(header), before);
});

test('Welcome opens Add and a connection notice follows offline, retry and recovery through teardown', () => {
  const { doc } = buildApp();
  const led = el(doc, 'span', { id: 'connection-led', class: 'led on' });
  const header = region(doc, 'channel-header', [led]);
  const newcomer = el(doc, 'p', { id: 'welcome-new-member' });
  doc.body.appendChild(header);
  doc.body.appendChild(newcomer);
  const before = snapshot(doc.body);
  let attempts = 0;
  window.navigator = { onLine: true };
  window.app.socket = { active: true, connect() { attempts++; } };
  const plugin = new HabitatLayout();
  plugin.start();
  const add = newcomer.nextSibling;
  add.click();
  assert.equal(plugin._dialog.hidden, false);
  plugin._toggleDialog(false);
  assert.equal(doc.activeElement, add);
  const banner = header.nextSibling;
  const line = banner.nextSibling;
  assert.equal(line.getAttribute('role'), 'status');
  const retry = banner.querySelector('button');
  assert.equal(banner.hidden, true);
  window.navigator.onLine = false;
  window.fire('offline');
  assert.equal(banner.hidden, false);
  assert.equal(line.textContent, HabitatLayout.TEXT.en.networkOffline);
  assert.equal(retry.hidden, true);
  led.setAttribute('class', 'led danger pulse');
  window.navigator.onLine = true;
  window.fire('online');
  assert.equal(line.textContent, HabitatLayout.TEXT.en.networkReconnecting);
  assert.equal(retry.hidden, true);
  window.app.socket.active = false;
  FakeMutationObserver.notify(led);
  assert.equal(line.textContent, HabitatLayout.TEXT.en.networkLost);
  assert.equal(retry.hidden, false);
  retry.click();
  assert.equal(attempts, 1);
  window.app.socket.active = false;
  led.setAttribute('class', 'led danger');
  FakeMutationObserver.notify(led);
  assert.equal(line.textContent, HabitatLayout.TEXT.en.networkLost);
  assert.equal(retry.hidden, true);
  led.setAttribute('class', 'led on');
  FakeMutationObserver.notify(led);
  assert.equal(banner.hidden, true);
  assert.equal(line.textContent, '');
  window.navigator.onLine = false;
  window.fire('offline');
  assert.equal(line.textContent, HabitatLayout.TEXT.en.networkOffline);
  plugin.stop();
  assert.equal(snapshot(doc.body), before);
  assert.equal(FakeMutationObserver.live.size, 0);
});

test('only the gallery adds a return-to-messages action to its empty results', () => {
  const { doc } = buildApp();
  const feed = el(doc, 'ul', { id: 'messages' });
  doc.body.appendChild(feed);
  const pinLists = ['pinned-list', 'pins-pip-list', 'threads-list-body'].map(id => el(doc, 'div', { id }));
  for (const panel of pinLists) doc.body.appendChild(panel);
  const list = el(doc, 'div', { id: 'media-gallery-body' });
  doc.body.appendChild(list);
  const close = el(doc, 'button', { id: 'media-gallery-close' });
  let closed = 0;
  close.addEventListener('click', () => closed++);
  doc.body.appendChild(close);
  const plugin = new HabitatLayout();
  plugin.start();
  for (const panel of pinLists) assert.equal(panel.nextSibling.hasAttribute('data-habitat-empty-action'), false);
  list.nextSibling.click();
  assert.equal(closed, 1);
  assert.equal(doc.activeElement, feed);
  plugin.stop();
  assert.equal(list.nextSibling, close);
});

test('on a desktop the account, call controls and settings sit bottom-left', () => {
  const app = buildApp();
  const plugin = new HabitatLayout();
  plugin.start();

  assert.equal(app.api.Layout.owner, 'HabitatLayout');
  assert.equal(app.doc.documentElement.getAttribute('data-habitat-layout'), 'desktop');
  assert.equal(app.doc.documentElement.getAttribute('data-habitat-layout-desktop'), '1');
  assert.equal(app.account.parentNode, app.footer);
  assert.equal(app.footer.children.at(-1), app.account, 'the account bar is the last thing in the footer');
  assert.equal(app.voiceControls.parentNode, app.footer);
  assert.ok(app.footer.children.indexOf(app.voiceControls) < app.footer.children.indexOf(app.account));
  assert.equal(app.voiceControls.style.getPropertyValue('position'), 'static');

  const tools = app.account.querySelector('[data-habitat-tools]');
  assert.deepEqual(tools.children.map((node) => node.getAttribute('id')),
    ['voice-mute-btn', 'voice-deafen-btn', 'open-settings-btn']);
  assert.ok(app.doc.getElementById('settings-panel').hasAttribute('data-habitat-emptied'));
  assert.ok(app.account.contains(app.doc.getElementById('mentions-btn')), 'mentions stay on the account bar');
  plugin.stop();
});

test('nothing leaves the sidebar without staying reachable', () => {
  const app = buildApp();
  const plugin = new HabitatLayout();
  plugin.start();

  const menu = app.header.querySelector('[data-habitat-menu]');
  assert.ok(menu.hidden, 'the menu starts closed');
  assert.ok(menu.contains(app.doc.getElementById('theme-popup-toggle')), 'Themes is in the server menu');
  assert.equal(menu.querySelector('#activities-btn'), null);
  const accountMenu = app.account.querySelector('[data-habitat-menu="account"]');
  assert.deepEqual(accountMenu.children.map(el => el.id), ['rename-btn', 'logout-btn']);
  assert.ok(app.account.contains(app.doc.getElementById('user-status-btn')));
  const body = app.doc.querySelector('[data-habitat-dialog-body]');
  assert.deepEqual(body.children, [app.join, app.create]);
  assert.ok(app.channels.querySelector('[data-habitat-add-button]'), 'the channel list offers the + button');
  plugin.stop();
});

test('account and rail menus label their original actions and restore the openers', () => {
  const { doc } = buildApp();
  window.app.user = { id: 17, username: 'ada', displayName: 'Ada Deniz' };
  window.app._getUserColor = () => '#abcdef';
  const before = snapshot(doc.body);
  const plugin = new HabitatLayout();
  plugin.start();
  for (const name of ['account', 'rail']) {
    const menu = doc.getElementById('habitat-menu-' + name);
    const trigger = doc.getElementById(menu.getAttribute('aria-labelledby'));
    assert.equal(menu.getAttribute('role'), 'menu');
    assert.equal(trigger.getAttribute('aria-haspopup'), 'menu');
    trigger.click();
    for (const row of menu.querySelectorAll('button')) {
      assert.equal(row.getAttribute('role'), 'menuitem');
      assert.ok(row.hasAttribute('data-habitat-label'));
    }
    if (name === 'account') {
      assert.equal(menu.firstElementChild.querySelector('strong').textContent, 'Ada Deniz');
      assert.equal(menu.firstElementChild.children[1].children[1].textContent, '@ada');
    }
    doc.fire('keydown', { key: 'Escape' });
    assert.equal(doc.activeElement, trigger);
  }
  plugin.stop();
  assert.equal(snapshot(doc.body), before);
});

test('switching the layout off puts every element back where it was', () => {
  const app = buildApp();
  const before = snapshot(app.doc.documentElement);
  app.doc.documentElement.setAttribute('data-habitat-boot', 'desktop');
  const plugin = new HabitatLayout();
  plugin.start();
  assert.notEqual(snapshot(app.doc.documentElement), before);
  assert.equal(app.doc.documentElement.hasAttribute('data-habitat-boot'), false);

  plugin._disengage();
  assert.equal(snapshot(app.doc.documentElement), before);
  assert.deepEqual(habitatMarks(app.doc), []);
  assert.equal(app.voiceControls.style.getPropertyValue('position'), 'absolute');
  assert.equal(app.api.Layout.owner, null);
  assert.equal(app.data.get('HabitatLayout/layoutOn'), '0');

  plugin._engage();
  assert.equal(app.data.get('HabitatLayout/layoutOn'), '1');
  plugin.stop();
  assert.equal(snapshot(app.doc.documentElement), before);
  assert.equal(app.doc.listenerCount(), 0, 'stop() leaves no document listeners behind');
  assert.equal(app.media.listenerCount(), 0);
  assert.equal(app.phoneMedia.listenerCount(), 0);
  assert.equal(app.styles.size, 0);
  assert.equal(app.data.get('HabitatLayout/layoutOn'), '1', 'stop() does not change the saved choice');
});

for (const [shape, options] of [
  ['desktop', { desktop: true }], ['tablet', { desktop: false }], ['phone', { desktop: false, phone: true }]
]) {
  test(`Messages switches the sidebar and restores the native ${shape} navigation`, () => {
    const { doc, rail, split, dms, badge, api, header } = buildApp(options);
    const close = el(doc, 'button', { id: 'mobile-sidebar-close' });
    header.appendChild(close);
    const title = el(doc, 'h3', { id: 'channel-header-name' });
    doc.body.appendChild(title);
    doc.body.appendChild(region(doc, 'message-list'));
    let searches = 0;
    window.app._openQuickSwitcher = () => { searches++; };
    api.currentChannel = 'general';
    badge.textContent = '3';
    const mentionCount = el(doc, 'span', { id: 'mentions-btn-count' });
    mentionCount.textContent = '2';
    doc.getElementById('mentions-btn').appendChild(mentionCount);
    const divider = el(doc, 'div', { class: 'server-separator' });
    rail.insertBefore(divider, rail.children[1]);
    const before = snapshot(doc.documentElement);
    const layout = new HabitatLayout();
    layout.start();

    const inbox = doc.querySelector('[data-habitat-inbox]');
    const nav = doc.querySelector('[data-habitat-nav]');
    const home = doc.getElementById('home-server');
    assert.equal(inbox.parentNode, options.desktop || options.phone ? rail : nav);
    if (options.desktop) {
      assert.equal(inbox.nextSibling, divider);
      assert.equal(divider.nextSibling, home);
    }
    const serverCount = home.querySelector('[data-habitat-count]');
    assert.equal(serverCount.textContent, '2');
    assert.equal(home.getAttribute('aria-describedby'), 'mentions-btn mentions-btn-count');
    mentionCount.style.display = 'none';
    FakeMutationObserver.notify(mentionCount);
    assert.equal(serverCount.textContent, '');
    assert.equal(home.hasAttribute('aria-describedby'), false);
    assert.equal(inbox.getAttribute('aria-controls'), dms.id);
    assert.equal(doc.querySelector('[data-habitat-lists], [data-habitat-inbox-page]'), null);
    const state = name => {
      assert.equal(split.getAttribute('data-habitat-list'), name);
      assert.equal(nav.parentNode, name === 'messages' ? header : split.parentNode);
      assert.equal(close.parentNode, header);
      if (name === 'messages') assert.equal(header.firstElementChild, nav);
      else assert.ok(nav.nextSibling.hasAttribute('data-habitat-dm-home'));
      assert.equal(doc.querySelector('[data-haven-region="navigation-sidebar"]').getAttribute('aria-labelledby'),
        name === 'messages' ? 'dm-list' : 'channel-list');
      assert.equal(inbox.getAttribute('aria-pressed'), String(name === 'messages'));
      assert.equal(home.getAttribute('aria-pressed'), String(name === 'channels'));
    };
    state('channels');
    inbox.focus();
    inbox.fire('click');
    state('messages');
    assert.equal(doc.activeElement, inbox);
    assert.equal(api.currentChannel, 'general', 'browsing messages leaves the conversation alone');
    assert.equal(inbox.querySelector('[data-habitat-count]').textContent, '3');
    nav.querySelector('[data-habitat-jump]').fire('click');
    assert.equal(searches, 1);
    FakeMutationObserver.notify(title);
    state('messages');
    inbox.fire('click');
    state('channels');
    api.currentChannel = 'dm';
    doc.body.setAttribute('class', 'viewing-dm');
    FakeMutationObserver.notify(title);
    state('messages');
    badge.style.display = 'none';
    FakeMutationObserver.notify(badge);
    assert.equal(inbox.querySelector('[data-habitat-count]').textContent, '');
    home.fire('click');
    state('channels');
    inbox.fire('click');
    state('messages');
    doc.body.removeAttribute('class');
    api.currentChannel = null;
    FakeMutationObserver.notify(title);
    state('messages');
    api.currentChannel = 'general';
    FakeMutationObserver.notify(title);
    state('channels');
    layout.stop();
    assert.equal(snapshot(doc.documentElement), before);
    assert.equal(FakeMutationObserver.live.size, 0);
  });
}

test('the empty Messages view keeps its search, real shortcuts, creation and saved organization controls', () => {
  const { doc, dms } = buildApp({ desktop: true });
  const group = el(doc, 'button', { id: 'new-group-dm-btn' });
  const sort = el(doc, 'button', { id: 'dm-sort-btn', title: 'Sort DMs', 'data-i18n-title': 'channels.dm_sort' });
  const organize = el(doc, 'button', { id: 'organize-dms-btn', title: 'Organize DMs', 'data-i18n-title': 'app.actions.organize_dms' });
  const label = el(doc, 'span', { class: 'section-label-text' });
  label.textContent = 'Özel mesajlar';
  const tools = el(doc, 'span', {}, [group, sort, organize]);
  const heading = el(doc, 'h5', { id: 'dm-toggle-header' }, [label, tools]);
  dms.prepend(heading);
  dms.style.display = 'none';
  const events = [];
  const app = window.app;
  app.user = { id: 11 };
  app.socket = { emit: (name, data) => events.push([name, data.targetUserId]) };
  app._closeMobilePanels = () => events.push('close drawers');
  app._openGroupPicker = ({ directLabel, query }) => events.push([directLabel, query]);
  doc.getElementById('mentions-btn').addEventListener('click', () => events.push('mentions'));
  app._openQuickSwitcher = () => doc.body.appendChild(el(doc, 'div', { id: 'quick-switcher-overlay' }, [
    el(doc, 'div', { class: 'quick-switcher-box' }, [el(doc, 'input', { id: 'quick-switcher-input' })])]));
  const before = snapshot(doc.body);
  const layout = new HabitatLayout();
  layout.start();
  const dmHome = doc.querySelector('[data-habitat-dm-home]');
  assert.ok(dmHome.hidden);
  doc.querySelector('[data-habitat-inbox]').click();
  assert.ok(!dmHome.hidden && dmHome.contains(heading) && !dms.contains(heading));
  const jump = doc.querySelector('[data-habitat-jump]');
  assert.equal(jump.querySelector('span').textContent, 'Find or start a conversation');
  jump.getBoundingClientRect = () => ({ left: 80, right: 312, bottom: 148 });
  jump.click();
  // The switcher opens beneath Find: the fixed overlay cannot resolve a CSS anchor in the sidebar.
  const overlay = doc.getElementById('quick-switcher-overlay');
  assert.equal(overlay.style.getPropertyValue('--hb-switcher-top'), (148 / 16) + 'rem');
  assert.equal(overlay.style.getPropertyValue('--hb-switcher-start'), (80 / 16) + 'rem');
  doc.getElementById('quick-switcher-input').value = '@Ada';
  doc.querySelector('.quick-switcher-box button').click();
  const fixed = dmHome.querySelectorAll('[data-habitat-dm-shortcut]');
  assert.equal(fixed.length, 2);
  fixed.forEach(button => button.click());
  const plus = heading.querySelector('[data-habitat-new-dm]');
  assert.equal(label.nextSibling, plus);
  assert.equal(label.parentNode, heading.querySelector('[data-habitat-dm-title]'));
  assert.equal(label.parentNode.nextSibling, tools);
  assert.equal(plus.querySelector('svg').getAttribute('aria-hidden'), 'true');
  plus.click();
  assert.deepEqual(events, [['New direct message', 'Ada'], 'close drawers', 'mentions', ['start-dm', 11],
    'close drawers', ['New direct message', '']]);
  assert.ok(heading.contains(sort) && heading.contains(organize));
  for (const tool of [sort, organize]) {
    assert.equal(tool.getAttribute('aria-label'), tool.title);
    assert.equal(tool.getAttribute('data-i18n-aria-label'), tool.getAttribute('data-i18n-title'));
  }
  jump.click();
  const switcher = doc.querySelector('.quick-switcher-box');
  layout.stop();
  assert.ok(!switcher.querySelector('[data-habitat-start-dm]'));
  switcher.parentNode.remove();
  assert.equal(snapshot(doc.body), before);
});

test('DM rows keep Haven’s group glyph, refresh custom status, and close locally through either control', () => {
  const { doc } = buildApp({ desktop: true });
  const row = (code, text) => {
    const name = el(doc, 'span', { class: 'channel-name' });
    name.textContent = text;
    return el(doc, 'div', { class: 'channel-item dm-item', 'data-code': code, role: 'listitem' }, [
      el(doc, 'span', { class: 'channel-hash' }), name, el(doc, 'button', { class: 'channel-more-btn' })]);
  };
  const list = doc.getElementById('dm-list');
  const direct = row('one', 'Ada');
  const group = row('many', 'Friends');
  list.appendChild(direct);
  list.appendChild(group);
  const menu = el(doc, 'div', { id: 'dm-ctx-menu' });
  doc.body.appendChild(menu);
  const partner = { id: 4, username: 'Ada', statusText: 'Reading', online: true, status: 'away' };
  const dm = { is_dm: 1, code: 'one', dm_target: partner };
  const app = window.app;
  app.channels = [dm, { is_dm: 1, is_group: 1, code: 'many', group_members: [{}, {}, {}], group_pending: [{}] }];
  app._onlineByChannel = new Map([['one', [partner]]]);
  app._getUserColor = () => 'jade';
  let hidden = [];
  app._getHiddenChannels = () => hidden;
  app._setHiddenChannels = codes => { hidden = codes; };
  app._renderChannels = () => {};
  const before = snapshot(doc.body);
  const layout = new HabitatLayout();
  layout.start();
  const face = direct.querySelector('[data-habitat-dm-avatar]');
  assert.ok(face.querySelector('[data-habitat-avatar-id="4"]'));
  const dot = () => face.querySelector('.habitat-presence-dot');
  assert.equal(dot().getAttribute('class'), 'habitat-presence-dot away');
  assert.equal(dot().getAttribute('aria-label'), 'app.profile.away');
  assert.equal(dot().getAttribute('role'), 'img');
  const subtitle = 'data-habitat-dm-subtitle';
  assert.equal(direct.querySelector('.channel-name').getAttribute(subtitle), 'Reading');
  partner.avatar = '/uploads/ada.png';
  doc.fire('haven:presence-change', { detail: { channelCode: dm.code } });
  const photo = face.querySelector('img');
  assert.equal(photo.src, '/uploads/ada.png');
  partner.statusText = 'Writing';
  doc.fire('haven:presence-change', { detail: { channelCode: dm.code } });
  assert.equal(face.querySelector('img'), photo);
  assert.equal(direct.querySelector('.channel-name').getAttribute(subtitle), 'Writing');
  assert.ok(group.querySelector('.channel-hash') && !group.querySelector('[data-habitat-dm-avatar]'));
  assert.equal(group.querySelector('.channel-name').getAttribute(subtitle), '3 members');
  app._onlineByChannel.set('one', []);
  doc.fire('haven:presence-change', { detail: { channelCode: dm.code } });
  assert.equal(direct.querySelector('.channel-name').getAttribute(subtitle), null);
  assert.equal(dot().getAttribute('class'), 'habitat-presence-dot offline');
  assert.equal(dot().title, 'app.profile.offline');
  const close = direct.querySelector('[data-habitat-dm-close]');
  assert.equal(close.tabIndex, -1);
  assert.match(close.getAttribute('aria-label'), /Ada/);
  assert.ok(close.fire('click').stopped);
  assert.deepEqual(hidden, ['one']);
  app._dmCtxMenuCode = 'many';
  menu.querySelector('[data-action="dm-hide"]').click();
  assert.deepEqual(hidden, ['one', 'many']);
  FakeMutationObserver.notify(list);
  assert.equal(list.querySelectorAll('[data-habitat-dm-close]').length, 2);
  layout.stop();
  assert.equal(snapshot(doc.body), before);
});

test('closing the active DM returns to Messages and focuses a surviving neighbour or New conversation', () => {
  const { doc, dms, split } = buildApp({ desktop: true });
  const list = doc.getElementById('dm-list');
  const menu = el(doc, 'div', { id: 'dm-ctx-menu' });
  doc.body.appendChild(menu);
  dms.prepend(el(doc, 'h5', { id: 'dm-toggle-header' }, [el(doc, 'button', { id: 'new-group-dm-btn' })]));
  const app = window.app;
  const codes = ['a', 'b', 'folded', 'c'];
  app.channels = codes.map(code => ({ code, is_dm: 1, is_group: 1 }));
  let hidden = [];
  app._getHiddenChannels = () => hidden;
  app._setHiddenChannels = value => { hidden = value; };
  app._renderChannels = () => list.replaceChildren(...codes.filter(code => !hidden.includes(code)).map(code => {
    const row = el(doc, 'div', { class: 'dm-item', 'data-code': code });
    if (code === 'folded') row.style.display = 'none';
    return row;
  }));
  app._renderChannels();
  app.currentChannel = 'b';
  app._activeDMPip = 'c';
  app._leaveDmForWelcome = () => { app.currentChannel = null; };
  app._closeDMPiP = () => { app._activeDMPip = null; };
  list.dispatchEvent = event => {
    assert.equal(event.type, 'habitat:focus-dm-row');
    assert.ok(list.contains(event.detail));
    event.detail.focus();
  };
  const layout = new HabitatLayout();
  layout.start();
  doc.querySelector('[data-habitat-inbox]').click();
  FakeMutationObserver.notify(list);
  list.querySelector('.dm-item[data-code="b"] [data-habitat-dm-close]').click();
  assert.equal(app.currentChannel, null);
  assert.equal(app._activeDMPip, 'c');
  assert.equal(split.getAttribute('data-habitat-list'), 'messages');
  assert.equal(doc.activeElement.dataset.code, 'c');
  app.currentChannel = 'room';
  app._dmCtxMenuCode = 'c';
  menu.querySelector('[data-action="dm-hide"]').click();
  assert.equal(app.currentChannel, 'room');
  assert.equal(app._activeDMPip, null);
  assert.equal(doc.activeElement.dataset.code, 'a');
  app._dmCtxMenuCode = 'a';
  menu.querySelector('[data-action="dm-hide"]').click();
  assert.equal(doc.activeElement, doc.querySelector('[data-habitat-new-dm]'));
  layout.stop();
});

test('guests stay on channels and the Messages button is hidden in both shapes', () => {
  const { doc, split, media } = buildApp();
  doc.body.setAttribute('class', 'is-guest');
  const layout = new HabitatLayout();
  layout.start();
  for (const desktop of [true, false]) {
    media.set(desktop);
    doc.querySelector('[data-habitat-inbox]').fire('click');
    assert.equal(split.getAttribute('data-habitat-list'), 'channels');
  }
  assert.match(HabitatLayout.CSS, /body\.is-guest \[data-habitat-inbox\] \{ display: none; \}/);
  layout.stop();
});

test('a saved "off" choice is respected on start', () => {
  const app = buildApp({ layoutOn: '0' });
  const before = snapshot(app.doc.documentElement);
  const plugin = new HabitatLayout();
  plugin.start();
  assert.equal(snapshot(app.doc.documentElement), before);
  assert.equal(app.api.Layout.owner, null);
  plugin.stop();
});

test('on a tablet the sidebar keeps its account footer and native panels', () => {
  const app = buildApp({ desktop: false });
  const before = snapshot(app.doc.documentElement);
  const plugin = new HabitatLayout();
  plugin.start();

  assert.equal(app.doc.documentElement.getAttribute('data-habitat-layout'), 'compact');
  assert.equal(app.doc.documentElement.hasAttribute('data-habitat-layout-desktop'), false);
  assert.equal(app.footer.children.at(-1), app.account, 'the account bar closes the drawer');
  assert.deepEqual(app.doc.querySelector('[data-habitat-dialog-body]').children, [app.join, app.create],
    'the forms that left room for one channel are behind the + button');
  assert.ok(app.header.querySelector('[data-habitat-menu]').contains(app.actions));
  assert.equal(app.voiceControls.parentNode, app.context, 'the call controls stay in the members drawer');
  assert.equal(app.voiceControls.style.getPropertyValue('position'), 'absolute');

  plugin._disengage();
  assert.equal(snapshot(app.doc.documentElement), before);
  plugin.stop();
});

test('crossing the desktop breakpoint swaps one shape for the other cleanly', () => {
  const app = buildApp({ desktop: true });
  const before = snapshot(app.doc.documentElement);
  const plugin = new HabitatLayout();
  plugin.start();
  assert.equal(app.voiceControls.parentNode, app.footer);

  app.media.set(false);
  assert.equal(app.doc.documentElement.getAttribute('data-habitat-layout'), 'compact');
  assert.equal(app.voiceControls.parentNode, app.context);
  assert.equal(app.account.parentNode, app.footer);
  assert.equal(app.doc.querySelectorAll('[data-habitat-menu]').length, 3, 'nothing is built twice');
  assert.equal(app.doc.querySelectorAll('[data-habitat-dialog]').length, 1);

  app.media.set(true);
  assert.equal(app.doc.documentElement.getAttribute('data-habitat-layout'), 'desktop');
  assert.equal(app.voiceControls.parentNode, app.footer);
  assert.equal(app.api.Layout.owner, 'HabitatLayout');

  plugin.stop();
  assert.equal(snapshot(app.doc.documentElement), before);
});

test('the server banner keeps its translated action name while a touch-only phone suppresses its title', () => {
  const { doc } = buildApp({ desktop: false, phone: true });
  const match = window.matchMedia;
  const touchOnly = new FakeMedia(true);
  window.matchMedia = query => query === '(max-width: 768px) and (any-hover: none)' ? touchOnly : match(query);
  const plugin = new HabitatLayout();
  plugin.start();
  const banner = doc.querySelector('[data-habitat-menu-button]');
  assert.equal(banner.getAttribute('title'), null);
  assert.equal(banner.getAttribute('aria-label'), 'Server menu');
  doc.documentElement.lang = 'tr';
  doc.fire('haven:localechange');
  assert.equal(banner.getAttribute('aria-label'), 'Sunucu menüsü');
  assert.equal(banner.getAttribute('title'), null);
  touchOnly.set(false);
  assert.equal(banner.getAttribute('title'), banner.getAttribute('aria-label'));
  touchOnly.set(true);
  assert.equal(banner.getAttribute('title'), null);
  plugin.stop();
  assert.equal(touchOnly.listenerCount(), 0);
});

test('phone footer tabs share the rail selection and count, and restore every account control on rotation', async () => {
  const { doc, footer, account, phoneMedia, badge } = buildApp({ desktop: false, phone: true });
  const searchClose = el(doc, 'button', { id: 'search-panel-close' });
  const search = el(doc, 'div', { id: 'search-panel' }, [searchClose]);
  const right = el(doc, 'button', { id: 'mobile-users-btn' });
  doc.body.appendChild(search);
  doc.body.appendChild(right);
  search.style.display = 'none';
  const hits = [];
  right.addEventListener('click', () => hits.push('drawer'));
  window.app._mentionsOpen = async () => {
    hits.push('mentions');
    await Promise.resolve();
    search.style.display = 'flex';
  };
  const nativeAvatar = doc.getElementById('user-bar-avatar');
  const face = el(doc, 'span', { id: 'user-bar-face' });
  const frame = el(doc, 'span', { class: 'pfp-border' });
  nativeAvatar.appendChild(face);
  nativeAvatar.appendChild(frame);
  const mentionsCount = el(doc, 'span', { id: 'mentions-btn-count' });
  mentionsCount.textContent = '7';
  doc.getElementById('mentions-btn').appendChild(mentionsCount);
  badge.textContent = '3';
  const original = snapshot(doc.body);
  const layout = new HabitatLayout();
  layout.start();
  const tabs = footer.querySelector('[data-habitat-tabs]');
  Object.defineProperty(tabs, 'isConnected', { get() { return doc.body.contains(tabs); } });
  assert.equal(footer.children.at(-1), tabs);
  const [servers, messages, mentions, you] = tabs.querySelectorAll('button');
  const inbox = doc.querySelector('[data-habitat-inbox]');
  const menu = doc.getElementById('habitat-menu-account');
  assert.equal(you, nativeAvatar);
  assert.deepEqual(you.children.slice(0, 2), [face, frame]);
  assert.equal(mentions, doc.getElementById('mentions-btn'));
  assert.equal(servers.firstElementChild.textContent, '');
  assert.equal(messages.firstElementChild.textContent, '');
  assert.equal(doc.getElementById(mentions.getAttribute('aria-labelledby')).textContent, 'Mentions');
  assert.equal(mentions.getAttribute('aria-describedby'), mentionsCount.id);
  mentionsCount.style.display = 'none';
  FakeMutationObserver.notify(mentionsCount);
  assert.equal(mentions.getAttribute('aria-describedby'), null);
  assert.equal(messages.getAttribute('aria-label'), 'Messages · 3');
  inbox.click();
  assert.equal(messages.getAttribute('aria-selected'), 'true');
  messages.click();
  assert.equal(inbox.getAttribute('aria-pressed'), 'true');
  servers.click();
  assert.equal(inbox.getAttribute('aria-pressed'), 'false');
  tabs.querySelector('[role="tablist"]').fire('keydown', { key: 'ArrowRight', target: servers });
  assert.equal(doc.activeElement, messages);
  assert.equal(messages.getAttribute('tabindex'), '0');
  const unread = (await import('../public/js/modules/app-channel-unread.js')).default;
  const app = window.app;
  const closed = new Set(['ada']);
  app.channels = [{ code: 'ada', is_dm: 1 }, { code: 'friends', is_dm: 1, is_group: 1 }];
  app.unreadCounts = { ada: 4, friends: 2 };
  app._getHiddenChannels = () => [...closed];
  const checkCount = expected => {
    unread._updateDmSectionBadge.call(app);
    FakeMutationObserver.notify(badge);
    for (const button of [inbox, messages]) {
      assert.equal(String(button.querySelector('[data-habitat-count]').textContent), expected);
      assert.equal(button.getAttribute('aria-label'), expected ? 'Messages · ' + expected : 'Messages');
    }
  };
  checkCount('2'); // A closed DM's old unread count stays out of both controls.
  closed.delete('ada');
  app.unreadCounts.ada++;
  checkCount('7');
  app.unreadCounts.ada = 0;
  checkCount('2');
  closed.add('friends');
  checkCount('');
  app.user = { id: 17, username: 'ada', displayName: 'Ada Deniz' };
  app._getUserColor = () => '#abcdef';
  you.click();
  const identity = menu.firstElementChild;
  assert.ok(identity.hasAttribute('data-habitat-you-identity'));
  assert.equal(identity.querySelector('strong').textContent, 'Ada Deniz');
  assert.equal(identity.children[1].children[1].textContent, '@ada');
  const presenceLabel = identity.children[1].children[2];
  assert.equal(presenceLabel.textContent, 'app.profile.offline');
  app.socket = { connected: true };
  app.userStatus = 'invisible';
  doc.fire('haven:presence-change');
  assert.equal(presenceLabel.textContent, 'app.profile.invisible');
  assert.equal(identity.firstElementChild.getAttribute('data-habitat-avatar-id'), '17');
  assert.deepEqual(menu.querySelectorAll('button').map(row => row.id),
    ['rename-btn', 'user-status-btn', 'open-settings-btn', 'voice-mute-btn', 'voice-deafen-btn', 'logout-btn']);
  assert.equal(menu.hidden, false);
  mentions.click();
  await new Promise(setImmediate);
  assert.deepEqual(hits, ['mentions', 'drawer']);
  assert.equal(doc.activeElement, searchClose);
  for (const phone of [false, true, false]) {
    phoneMedia.set(phone);
    assert.equal(doc.body.contains(tabs), phone);
    assert.equal(account.contains(you), !phone);
    assert.ok(menu.contains(identity));
    assert.equal(menu.contains(doc.getElementById('open-settings-btn')), phone);
    assert.equal(menu.contains(doc.getElementById('user-status-btn')), phone);
    assert.equal(tabs.contains(mentions), phone);
  }
  phoneMedia.set(true);
  layout.stop();
  assert.equal(snapshot(doc.body), original);
});

test('at phone width the message box tools fold into one button, and unfold again', () => {
  const app = buildApp({ desktop: false, phone: true });
  const root = app.doc.documentElement;
  const plugin = new HabitatLayout();
  plugin.start();
  assert.ok(root.hasAttribute('data-compact-composer'), 'eight tools leave no room to type on a phone');
  assert.deepEqual(app.composerRefreshes, [true], 'the app re-places the buttons for the folded mode');

  app.phoneMedia.set(false);
  assert.equal(root.hasAttribute('data-compact-composer'), false, 'a tablet has room for the tools');
  assert.deepEqual(app.composerRefreshes, [true, false]);

  app.phoneMedia.set(true);
  plugin._disengage();
  assert.equal(root.hasAttribute('data-compact-composer'), false, 'switching the layout off hands the composer back');
  plugin.stop();
});

test('the composer goes back to what the member chose, not simply to unfolded', () => {
  const app = buildApp({ desktop: false, phone: true, foldSetting: true });
  const root = app.doc.documentElement;
  root.setAttribute('data-compact-composer', '');
  const plugin = new HabitatLayout();
  plugin.start();
  plugin._disengage();
  assert.ok(root.hasAttribute('data-compact-composer'), 'a member who folds the tools everywhere keeps them folded');
  plugin.stop();
});

test('the desktop composer is never folded by the layout', () => {
  const app = buildApp({ desktop: true, phone: false });
  const plugin = new HabitatLayout();
  plugin.start();
  assert.equal(app.doc.documentElement.hasAttribute('data-compact-composer'), false);
  assert.deepEqual(app.composerRefreshes, [false], 'the native toolbar refreshes with the Habitat defaults');
  plugin.stop();
});

test('the composer keeps one expression button: no sticker shortcut, and GIF stays in the page for its readers', () => {
  const { doc } = buildApp();
  const gif = el(doc, 'button', { id: 'gif-btn' }), emoji = el(doc, 'button', { id: 'emoji-btn' });
  const menu = el(doc, 'div'), picker = el(doc, 'div', { id: 'emoji-picker' });
  const composer = region(doc, 'composer', [menu, picker, el(doc, 'textarea'), gif, emoji, el(doc, 'button', { id: 'send-btn' })]);
  doc.body.appendChild(composer);
  const plugin = new HabitatLayout();
  plugin.start();
  assert.equal(doc.getElementById('habitat-sticker-btn'), null);
  assert.equal(gif.parentNode, composer, 'Haven and the picker still read the GIF button');
  assert.equal(gif.style.display, '', 'hidden by the layout sheet, never by the inline style Haven uses for permission');
  assert.match(HabitatLayout.CSS, /html\[data-habitat-layout\] #message-input-area #gif-btn \{ display: none; \}/);
  plugin.stop();
});

test('Mod Mode gets the native layout while it edits', () => {
  const app = buildApp();
  const before = snapshot(app.doc.body);
  const plugin = new HabitatLayout();
  plugin.start();

  app.doc.documentElement.setAttribute('data-haven-layout-editing', '1');
  app.doc.fire('haven:layout-editing', { detail: { active: true, owner: 'HabitatLayout' } });
  assert.equal(snapshot(app.doc.body), before);
  assert.equal(app.doc.documentElement.hasAttribute('data-habitat-layout-desktop'), false);

  app.doc.documentElement.removeAttribute('data-haven-layout-editing');
  app.doc.fire('haven:layout-editing', { detail: { active: false, owner: 'HabitatLayout' } });
  assert.equal(app.account.parentNode, app.footer);
  plugin.stop();
});

test('Members ignores the native saved width, floating size and move handles until Habitat disengages', async t => {
  const { doc, context, media } = buildApp();
  const navigation = doc.querySelector('[data-haven-region="navigation-sidebar"]');
  const handle = el(doc, 'div', { id: 'right-sidebar-resize-handle' });
  const leftHandle = el(doc, 'div', { id: 'sidebar-resize-handle' });
  context.prepend(handle);
  navigation.prepend(leftHandle);
  context.setAttribute('id', 'right-sidebar');
  context.setAttribute('data-panel-pos', 'center');
  context.setAttribute('class', 'right-sidebar mod-float collapsed');
  context.style.setProperty('height', '26rem');
  const storage = new Map([['haven_right_sidebar_width', 375], ['haven_sidebar_width', 320]]);
  globalThis.localStorage = { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) };
  t.after(() => { delete globalThis.localStorage; });
  const methods = (await import('../public/js/modules/app-ui.js')).default;
  methods._setupResizableSidebars();
  assert.equal(context.style.width, '375px');
  const before = snapshot(doc.body);
  const layout = new HabitatLayout();
  layout.start();
  const fixed = () => context.getAttribute('data-habitat-fixed-members');
  assert.equal(fixed(), 'desktop');
  assert.equal(context.style.width, '');
  assert.equal(context.style.getPropertyValue('height'), '');
  assert.equal(navigation.style.width, '320px');
  assert.equal(handle.fire('pointerdown', { button: 0, isPrimary: true, pointerType: 'mouse' }).defaultPrevented, undefined);
  assert.equal(handle.listeners.has('pointermove'), false);
  assert.match(HabitatLayout.CSS, /\[data-habitat-fixed-members="desktop"\] \{ min-width: 15rem; max-width: 15rem;/);
  assert.match(HabitatLayout.CSS, /\[data-habitat-fixed-members\] > #right-sidebar-resize-handle,[^{}]+#sidebar-toggle-btn, #mobile-right-close\) \{ display: none;/);
  const nativeCss = fs.readFileSync(path.join(ROOT, 'public/css/style-roles-layout-polls.css'), 'utf8');
  for (const selector of ['.right-sidebar[data-panel-pos="left"]', '.mod-float', '.right-sidebar.mod-float']) {
    assert.ok(nativeCss.includes(selector + ':where(:not([data-habitat-fixed-members])) {'), selector);
  }
  media.set(false);
  assert.equal(fixed(), 'compact');
  assert.equal(context.style.width, '');
  const collapsed = fs.readFileSync(path.join(ROOT, 'public/css/style-messages.css'), 'utf8');
  assert.match(collapsed, /\.right-sidebar\.collapsed:where\(:not\(\[data-habitat-fixed-members\]\)\) \{\s*width: 0 !important/);

  doc.documentElement.setAttribute('data-haven-layout-editing', '1');
  doc.fire('haven:layout-editing', { detail: { active: true, owner: 'HabitatLayout' } });
  const ModMode = require('../public/js/modmode.js');
  const editor = new ModMode();
  editor.panelDefs = { 'right-sidebar': editor.panelDefs['right-sidebar'] };
  editor._enablePanelMode();
  assert.equal(fixed(), 'compact');
  assert.equal(editor.panelHandles.size, 0, 'Settings offers no drag or keyboard target for Members');
  doc.documentElement.removeAttribute('data-haven-layout-editing');
  doc.fire('haven:layout-editing', { detail: { active: false, owner: 'HabitatLayout' } });
  layout._disengage();
  assert.equal(snapshot(doc.body), before);
  assert.equal(context.style.width, '375px');
  assert.equal(context.style.getPropertyValue('height'), '26rem');
  assert.equal(storage.get('haven_right_sidebar_width'), 375);
  context.getBoundingClientRect = () => ({ width: 375 });
  handle.setPointerCapture = () => {};
  handle.hasPointerCapture = () => false;
  handle.classList = { add() {}, remove() {} };
  window.addEventListener = window.removeEventListener = () => {};
  handle.fire('pointerdown', { pointerId: 1, clientX: 80, button: 0, isPrimary: true, pointerType: 'mouse' });
  handle.fire('pointerup', { pointerId: 1, clientX: 65 });
  assert.equal(context.style.width, '390px', 'the original handle resizes the native panel');
  assert.equal(storage.get('haven_right_sidebar_width'), 390);
  layout.stop();
});

test('another layout plugin that owns the layout is not disturbed', () => {
  const app = buildApp();
  app.api.Layout.owner = 'BraidLayout';
  const before = snapshot(app.doc.documentElement);
  const plugin = new HabitatLayout();
  plugin.start();
  assert.equal(snapshot(app.doc.documentElement), before);
  assert.equal(app.api.Layout.owner, 'BraidLayout');

  app.api.Layout.owner = null;
  app.doc.fire('haven:layout-owner-change', { detail: { owner: null } });
  assert.equal(app.api.Layout.owner, 'HabitatLayout');
  assert.equal(app.account.parentNode, app.footer);
  plugin.stop();
});

test('a missing public region leaves the page untouched instead of half moved', () => {
  const app = buildApp();
  app.footer.remove();
  const before = snapshot(app.doc.documentElement);
  const plugin = new HabitatLayout();
  const warn = console.warn;
  console.warn = () => {};
  try { plugin.start(); } finally { console.warn = warn; }
  assert.equal(snapshot(app.doc.documentElement), before);
  assert.equal(app.api.Layout.owner, null);
  plugin.stop();
});

test('Escape in the open Habitat server menu leaves Settings and the thread underneath it', () => {
  const { doc, header } = buildApp();
  const settings = el(doc, 'div', { class: 'modal-overlay' });
  doc.body.appendChild(settings);
  doc.body.appendChild(el(doc, 'div', { id: 'thread-panel' }));
  const ui = fs.readFileSync(path.join(ROOT, 'public/js/modules/app-ui.js'), 'utf8').replace(/^import .*;$/mg, '');
  const app = Function(ui.replace('export default', 'return'))();
  let reads = 0;
  app._markAllRead = () => reads++;
  app.socket = { connected: true };
  app._closeThread = () => assert.fail('closed the thread under the menu');
  app._bindEscapeShortcuts();
  const plugin = new HabitatLayout();
  plugin.start();
  const menu = header.querySelector('[data-habitat-menu]');
  header.querySelector('[data-habitat-menu-button]').click();
  doc.fire('keydown', { key: 'Escape', shiftKey: true });
  assert.equal(reads, 1);
  assert.equal(menu.hidden, false);
  const key = doc.fire('keydown', { key: 'Escape' });
  assert.ok(key.immediate && menu.hidden);
  assert.notEqual(settings.style.display, 'none');
  doc.fire('keydown', { key: 'Escape' });
  assert.equal(settings.style.display, 'none');
  plugin.stop();
});

test('Themes opens the member Interface page and restores the native popup on disengage', () => {
  const { doc } = buildApp();
  const themes = doc.getElementById('theme-popup-toggle');
  themes.setAttribute('aria-controls', 'theme-popup');
  themes.setAttribute('aria-expanded', 'false');
  const visited = [];
  themes.addEventListener('click', () => visited.push('popup'));
  doc.getElementById('open-settings-btn').addEventListener('click', () => visited.push('settings'));
  const look = el(doc, 'div', { 'data-sp': 'look' });
  doc.body.appendChild(el(doc, 'div', { class: 'settings-nav-user' }, [look]));
  look.addEventListener('click', () => visited.push('interface'));
  const plugin = new HabitatLayout();
  plugin.start();
  doc.querySelector('[data-habitat-menu-button]').click();
  themes.click();
  assert.deepEqual(visited, ['settings', 'interface']);
  assert.equal(themes.getAttribute('aria-controls'), 'settings-modal');
  assert.equal(doc.getElementById('habitat-menu-server').hidden, true);
  plugin.stop();
  assert.equal(themes.getAttribute('aria-controls'), 'theme-popup');
  assert.equal(themes.getAttribute('aria-expanded'), 'false');
  themes.click();
  assert.equal(visited.at(-1), 'popup');
});

test('server menu rows keep their names while the tooltip code holds the title', async () => {
  const app = buildApp();
  const plugin = new HabitatLayout();
  plugin.start();
  const menu = app.header.querySelector('[data-habitat-menu]');
  const toggle = app.header.querySelector('[data-habitat-menu-button]');
  const theme = app.doc.getElementById('theme-popup-toggle');

  toggle.fire('click');
  assert.equal(menu.hidden, false);
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  assert.equal(theme.getAttribute('data-habitat-label'), 'Theme');

  // What the app's tooltip does on hover: title off, aria-label on.
  toggle.fire('click');
  theme.removeAttribute('title');
  theme.setAttribute('aria-label', 'Tema');
  toggle.fire('click');
  assert.equal(theme.getAttribute('data-habitat-label'), 'Tema');

  menu.fire('click', { target: theme });
  await tick();
  assert.ok(menu.hidden, 'choosing a row closes the menu');

  toggle.fire('click');
  app.doc.fire('pointerdown', { target: app.channels });
  assert.ok(menu.hidden, 'a press outside closes the menu');
  plugin.stop();
});

test('server menu opens on Invite and keeps appearance after the server actions in keyboard order', () => {
  const { doc, header, context, actions } = buildApp();
  const invite = el(doc, 'button', { id: 'right-btn-invite-popout', title: 'Invite Users' });
  context.appendChild(el(doc, 'div', { id: 'sidebar-invite-panel' }, [invite]));
  const directory = el(doc, 'button', { id: 'sidebar-members-btn', title: 'All Members' });
  actions.appendChild(directory);
  const roster = el(doc, 'div', { class: 'panel' });
  context.querySelector('[data-haven-region="member-list"]').appendChild(roster);
  const title = el(doc, 'h5', { class: 'panel-title' });
  roster.appendChild(title);
  const before = snapshot(doc.documentElement);
  window.app._hasAnyAdminSettingsAccess = () => true;
  window.app._hasPerm = key => key === 'manage_roles';
  const layout = new HabitatLayout();
  layout.start();
  header.querySelector('[data-habitat-menu-button]').click();
  const menu = doc.getElementById('habitat-menu-server');
  const rows = layout._menuRows(menu);
  assert.equal(doc.activeElement, invite);
  // All Members stays a server menu row; the Members title carries a small copy of it.
  assert.equal(directory.parentElement, menu.querySelector('#sidebar-members-btn')?.parentElement);
  assert.ok(menu.contains(directory));
  assert.notEqual(directory.parentElement, roster);
  assert.equal(directory.getAttribute('aria-label'), 'All Members');
  const shortcut = title.nextSibling;
  assert.ok(shortcut.hasAttribute('data-habitat-directory'), 'a small All Members button sits right after the Members title');
  assert.equal(shortcut.getAttribute('aria-label'), 'All Members');
  assert.equal(shortcut.title, 'All Members');
  assert.equal(shortcut.getAttribute('data-i18n-aria-label'), 'modals.all_members.title');
  assert.equal(shortcut.firstElementChild.getAttribute('data-habitat-mark'), 'members');
  let opened = 0;
  directory.addEventListener('click', () => opened++);
  shortcut.click();
  assert.equal(opened, 1, 'it opens the same directory as the server menu row');
  directory.style.display = 'none';
  FakeMutationObserver.notify(directory);
  assert.ok(shortcut.hidden, 'it follows the permission Haven writes on the real button');
  directory.style.display = '';
  FakeMutationObserver.notify(directory);
  assert.ok(!shortcut.hidden);
  assert.deepEqual(rows.map(row => row.getAttribute('data-habitat-label')), [
    'Invite people', 'Server settings', 'Create channel', 'Roles & permissions', 'Notification settings', 'Mark all as read', 'Edit profile', 'Hide muted channels', 'Theme', 'All Members'
  ]);
  assert.deepEqual(rows.slice(1, 8).map(row => row.firstElementChild.getAttribute('data-habitat-mark')),
    ['gear', 'plus', 'shield', 'bell', 'check-circle', 'user', 'eye-off']);
  assert.equal(menu.getAttribute('role'), 'menu');
  for (const index of [4, 6]) assert.equal(rows[index].previousElementSibling.getAttribute('role'), 'separator');
  assert.equal(rows[7].getAttribute('role'), 'menuitemcheckbox');
  let bulkReads = 0;
  window.app._markAllRead = () => bulkReads++;
  rows[5].click();
  assert.equal(bulkReads, 1);
  rows[7].click();
  assert.equal(rows[7].getAttribute('aria-checked'), 'true');
  assert.ok(doc.getElementById('channel-list').hasAttribute('data-habitat-hide-muted'));
  assert.equal(actions.previousElementSibling.getAttribute('role'), 'separator');
  menu.fire('keydown', { key: 'ArrowDown' });
  assert.equal(doc.activeElement, rows[1]);
  menu.fire('keydown', { key: 'End' });
  assert.equal(doc.activeElement, directory);
  layout.stop();
  assert.equal(snapshot(doc.documentElement), before);
});

// Use Haven's actual template application and submit handlers. Only the transport
// is simulated, so requests and server replies can be asserted independently.
function channelDialog({ canCreate = true, prepare, ...options } = {}) {
  const app = buildApp(options);
  const byId = id => app.doc.getElementById(id);
  app.create.style.display = canCreate ? 'block' : 'none';
  const socket = Object.assign(new EventEmitter(), { connected: true });
  function methods(file) {
    const source = fs.readFileSync(path.join(ROOT, 'public/js/modules', file), 'utf8');
    return Function('t', source.replace('export default', 'return'))((key, params) =>
      key === 'habitat.server_notice.category_set' ? `Category set to "${params.name}"` : key);
  }
  const toasts = [];
  const haven = Object.assign(window.app, methods('app-role-tools.js'), methods('app-channel-menu.js'),
    methods('app-socket-channels.js'), methods('app-server-notices.js'), {
      socket, user: { id: 17, isAdmin: canCreate }, _escapeHtml: x => x, channels: [],
      _revertPendingChannelToggle() {}, _restoreRefusedDraft() {}, switchChannel() {},
      _showToast: (msg, type) => toasts.push({ msg, type })
    });
  haven._listenChannelsAndMessages();
  haven._listenPresenceAndVoice();
  haven._renderChannelTemplates();
  haven._bindChannelForms();
  prepare?.(byId, haven);
  const before = snapshot(app.doc.documentElement);
  const plugin = new HabitatLayout();
  plugin.start();
  haven._renderChannels = () => {};
  const add = app.channels.querySelector('[data-habitat-add-button]');
  const dialog = app.doc.querySelector('[data-habitat-dialog]');
  add.click();
  const create = byId('habitat-panel-create'), join = byId('habitat-panel-join');
  return { ...app, plugin, socket, dialog, add, byId, create, join, before, toasts,
    createTab: byId('habitat-tab-create'), joinTab: byId('habitat-tab-join'),
    name: byId('new-channel-name'), code: byId('channel-code-input') };
}

test('the Add backdrop dismisses only its own form and a nested question keeps its keys', () => {
  const a = channelDialog();
  a.dialog.fire('pointerdown', { target: a.name });
  assert.ok(!a.dialog.hidden);
  const question = el(a.doc, 'div', { class: 'modal-confirm' });
  a.doc.body.appendChild(question);
  assert.ok(!a.doc.fire('keydown', { key: 'Tab', target: question }).defaultPrevented);
  a.doc.fire('keydown', { key: 'Escape', target: question });
  assert.ok(!a.dialog.hidden);
  question.remove();
  a.dialog.fire('pointerdown', { target: a.dialog });
  assert.ok(a.dialog.hidden);
  assert.equal(a.doc.activeElement, a.add);
  a.plugin.stop();
});

test('Create opens first with keyboard tabs, template cards and the original advanced controls', () => {
  const a = channelDialog();
  const { doc, dialog, byId, create, join } = a;
  assert.equal(doc.activeElement, a.name);
  assert.equal(a.createTab.getAttribute('aria-selected'), 'true');
  assert.ok(join.hidden && !create.hidden);
  const tabs = dialog.querySelector('[role="tablist"]');
  tabs.fire('keydown', { key: 'ArrowRight', target: a.createTab });
  assert.ok(create.hidden && !join.hidden);
  assert.equal(doc.activeElement, a.joinTab);
  tabs.fire('keydown', { key: 'ArrowLeft', target: a.joinTab });
  const group = create.querySelector('[role="radiogroup"]');
  const [chat, voice] = group.querySelectorAll('[role="radio"]');
  const template = byId('new-channel-template');
  assert.equal(template.value, 'b:chat');
  assert.equal(chat.getAttribute('aria-checked'), 'true');
  group.fire('keydown', { key: 'ArrowRight', target: chat });
  assert.equal(doc.activeElement, voice);
  assert.equal(template.value, 'b:voice_room');
  assert.equal(voice.getAttribute('aria-checked'), 'true');
  assert.equal(byId('new-channel-text').checked, false);
  assert.equal(byId('new-channel-media').checked, false);
  assert.equal(byId('new-channel-voice').checked, true);
  assert.equal(create.querySelector('[type="submit"]').textContent, 'Create room');
  const options = byId('habitat-channel-options');
  assert.ok(options.hidden);
  const toggle = create.querySelector('[data-habitat-advanced]');
  toggle.click();
  assert.ok(!options.hidden);
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  for (const id of ['new-channel-template', 'new-channel-template-del', 'new-channel-temporary',
    'new-channel-duration', 'new-channel-add-all', 'new-channel-topic',
    'new-channel-readonly', 'new-channel-slowmode', 'new-channel-text', 'new-channel-media', 'new-channel-voice']) {
    assert.ok(options.contains(byId(id)), id);
  }
  assert.ok(!options.contains(byId('new-channel-private')) && create.contains(byId('new-channel-private')));
  template.value = 'b:announcements';
  template.fire('change');
  assert.equal(voice.getAttribute('aria-checked'), 'false');
  assert.equal(chat.getAttribute('aria-checked'), 'false');
  assert.ok(byId('new-channel-readonly').checked);
  a.name.value = 'draft';
  const escape = doc.fire('keydown', { key: 'Escape' });
  assert.ok(dialog.hidden && escape.immediate);
  assert.equal(doc.activeElement, a.add);
  a.add.click();
  assert.equal(template.value, 'b:chat');
  assert.equal(a.name.value, '');
  assert.ok(options.hidden && join.hidden);
  a.plugin._disengage();
  assert.equal(snapshot(doc.documentElement), a.before);
  a.plugin.stop();
});

test('members without create permission only see Join, including after permissions change', () => {
  const a = channelDialog({ canCreate: false, desktop: false, phone: true, lang: 'tr' });
  assert.equal(a.add.getAttribute('aria-label'), 'Kanal ekle');
  assert.ok(a.createTab.hidden && a.create.hidden && !a.joinTab.hidden && !a.join.hidden);
  assert.equal(a.doc.activeElement, a.code);
  a.dialog.querySelector('[role="tablist"]').fire('keydown', { key: 'ArrowLeft', target: a.joinTab });
  assert.equal(a.doc.activeElement, a.joinTab);
  a.join.fire('submit');
  assert.equal(a.doc.activeElement, a.code);
  assert.equal(a.join.querySelector('[role="alert"]').textContent, 'Bir kanal kodu gir.');
  const close = a.dialog.querySelector('[data-habitat-dialog-close]');
  const submit = a.join.querySelector('[type="submit"]');
  submit.focus();
  assert.ok(a.doc.fire('keydown', { key: 'Tab' }).defaultPrevented);
  assert.equal(a.doc.activeElement, close);
  a.doc.fire('keydown', { key: 'Tab', shiftKey: true });
  assert.equal(a.doc.activeElement, submit);
  close.click();
  assert.equal(a.doc.activeElement, a.add);
  const gate = a.doc.querySelector('[data-haven-region="create-channel"]');
  gate.style.display = 'block';
  a.add.click();
  assert.equal(a.doc.activeElement, a.name);
  gate.style.display = 'none';
  FakeMutationObserver.notify(gate);
  assert.ok(a.create.hidden && a.createTab.hidden);
  assert.equal(a.doc.activeElement, a.code);
  a.plugin.stop();
});

test('a refused create keeps the settings for retry and only the creator’s matching success closes it', () => {
  const a = channelDialog();
  const calls = [];
  a.socket.on('create-channel', data => calls.push(data));
  a.create.querySelectorAll('[role="radio"]')[1].click();
  assert.ok(a.create.querySelector('[type="submit"]').disabled);
  a.name.value = '   ';
  a.name.fire('input');
  assert.ok(a.create.querySelector('[type="submit"]').disabled);
  a.name.value = 'studio';
  a.name.fire('input');
  assert.equal(a.create.querySelector('[type="submit"]').disabled, false);
  a.create.fire('submit');
  a.create.fire('submit');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, 'studio');
  assert.equal(calls[0].textEnabled, false);
  assert.equal(Object.hasOwn(calls[0], 'isForum'), false);
  const submit = a.create.querySelector('[type="submit"]');
  assert.ok(submit.disabled && !a.dialog.hidden);
  assert.equal(submit.textContent, 'Creating…');
  assert.equal(submit.getAttribute('aria-busy'), 'true');
  assert.equal(submit.style.inlineSize, '40px');
  a.socket.emit('channel-created', { name: 'studio', created_by: 21 });
  a.socket.emit('error-msg', 'Message not found');
  assert.ok(submit.disabled);
  const error = 'Channel name contains invalid characters';
  a.socket.emit('error-msg', error);
  assert.equal(a.create.querySelector('[role="alert"]').textContent, error);
  assert.ok(!a.dialog.hidden && !submit.disabled);
  assert.equal(a.doc.activeElement, a.name);
  assert.equal(submit.getAttribute('aria-busy'), 'false');
  assert.equal(submit.style.inlineSize, '');
  assert.equal(a.name.getAttribute('aria-invalid'), 'true');
  a.name.fire('input');
  assert.equal(a.name.getAttribute('aria-invalid'), null);
  assert.equal(a.name.value, 'studio');
  assert.equal(a.byId('new-channel-template').value, 'b:voice_room');
  a.create.fire('submit');
  a.socket.emit('channel-created', { name: 'studio', created_by: 17 });
  assert.ok(a.dialog.hidden);
  assert.equal(a.doc.activeElement, a.add);
  assert.equal(window.app._habitatAddError, undefined);
  a.plugin.stop();
});

test('the category plus assigns the new channel only after its matching creation receipt', () => {
  const a = channelDialog();
  a.plugin._toggleDialog(false);
  const category = el(a.doc, 'h5', { 'data-category': 'Studio' });
  a.channels.appendChild(category);
  a.plugin._addSidebarActions(category);
  const plus = category.querySelector('[data-habitat-row-action="plus"]');
  assert.equal(plus.getAttribute('aria-label'), plus.title);
  assert.equal(plus.fire('click').stopped, true);
  const assigned = [];
  a.socket.on('set-channel-category', data => assigned.push(data));
  a.name.value = 'mix';
  a.create.fire('submit');
  a.socket.emit('channel-created', { code: 'aaaa1111', name: 'mix', created_by: 21 });
  a.socket.emit('channel-created', { code: 'bbbb2222', name: 'other', created_by: 17 });
  assert.deepEqual(assigned, []);
  category.remove();
  const redrawn = el(a.doc, 'h5', { 'data-category': 'Studio' });
  a.channels.appendChild(redrawn);
  a.plugin._addSidebarActions(redrawn);
  a.socket.emit('channel-created', { code: 'cccc3333', name: 'mix', created_by: 17 });
  assert.deepEqual(assigned, [{ code: 'cccc3333', category: 'Studio' }]);
  assert.ok(a.dialog.hidden);
  assert.equal(a.doc.activeElement, redrawn.querySelector('[data-habitat-row-action="plus"]'));
  assert.equal(a.toasts.at(-1).msg, 'toasts.channel_created');
  const afterCreation = a.toasts.length;
  const success = message => a.socket.emit('toast', { message, type: 'success' });
  success('Category set to "Other"');
  redrawn.querySelector('[data-habitat-row-action="plus"]').click();
  success('Category set to "Studio"');
  assert.equal(a.dialog.hidden, false, 'the delayed success leaves the fresh dialog open');
  success('Category set to "Studio"'); // A later manual edit keeps its receipt.
  assert.deepEqual(a.toasts.slice(afterCreation), [
    { msg: 'Category set to "Other"', type: 'success' },
    { msg: 'Category set to "Studio"', type: 'success' },
  ]);
  assert.equal(window.app._habitatAddToast, undefined);
  a.name.value = 'kitchen';
  a.create.fire('submit');
  a.socket.emit('channel-created', { code: 'dddd4444', name: 'kitchen', created_by: 17 });
  const refusal = "You don't have permission to set categories";
  a.socket.emit('error-msg', refusal);
  assert.deepEqual(a.toasts.at(-1), { msg: refusal, type: 'error' });
  assert.equal(window.app._habitatAddToast, undefined);
  success('Category set to "Studio"');
  assert.equal(a.toasts.at(-1).msg, 'Category set to "Studio"');
  a.plugin.stop();
});

test('room shortcuts inherit channel permissions and operate on their own room', async () => {
  const { doc } = buildApp();
  const layout = new HabitatLayout();
  const calls = [];
  const makeRow = () => el(doc, 'div', { 'data-code': 'studio' }, [el(doc, 'button', { class: 'channel-more-btn' })]);
  const trigger = el(doc, 'button', { 'data-action': 'channel-functions' });
  trigger.addEventListener('click', () => calls.push('functions'));
  window.t = key => key;
  window.app = {
    user: { id: 7 }, _ctxMenuEl: el(doc, 'div', {}, [trigger]),
    _canAddChannelMembers: (await import('../public/js/modules/app-channel-add-members.js')).default._canAddChannelMembers,
    _hasGlobalPerm: () => false,
    _openAddChannelMembers: code => calls.push('invite ' + code),
    _openChannelCtxMenu: code => calls.push('settings ' + code),
  };
  const denied = makeRow();
  layout._addSidebarActions(denied, { code: 'private' });
  assert.equal(denied.querySelectorAll('[data-habitat-row-action]').length, 0);
  const allowed = makeRow();
  layout._addSidebarActions(allowed, { code: 'studio', is_private: 1, canInvitePrivate: true, canManageSettings: true });
  const actions = allowed.querySelectorAll('[data-habitat-row-action]');
  assert.deepEqual(actions.map(b => b.dataset.habitatRowAction), ['invite', 'gear']);
  for (const button of actions) {
    assert.equal(button.tabIndex, -1);
    assert.ok(button.title);
    assert.equal(button.getAttribute('aria-label'), button.title);
    assert.equal(button.fire('click').stopped, true);
  }
  assert.deepEqual(calls, ['invite studio', 'settings studio', 'functions']);
  assert.equal(doc.activeElement, trigger);

  const marks = (channel, perm, voice = false) => {
    const row = makeRow();
    if (voice) row.setAttribute('data-habitat-voice-room', '');
    window.app._hasGlobalPerm = key => key === perm;
    layout._addSidebarActions(row, channel);
    return row.querySelectorAll('[data-habitat-row-action]').map(button => button.dataset.habitatRowAction);
  };
  for (const perm of ['invite_users', 'manage_server']) {
    assert.deepEqual(marks({ code: 'public' }, perm), ['invite']);
    assert.deepEqual(marks({ code: 'private', code_visibility: 'private' }, perm), []);
  }
  assert.deepEqual(marks({ code: 'public', canManageSettings: true }, 'kick_user'), ['members', 'gear']);
  assert.deepEqual(marks({ code: 'voice' }, 'invite_users', true), ['members']);
  window.app.channels = [{ id: 1, is_private: 1, created_by: 9 }];
  assert.deepEqual(marks({ code: 'child', parent_channel_id: 1 }, 'invite_users'), ['members']);
  window.app.channels[0].created_by = window.app.user.id;
  assert.deepEqual(marks({ code: 'child', parent_channel_id: 1 }, null), ['invite']);
  window.app._hasGlobalPerm = key => key === 'kick_user';
  const removal = makeRow();
  layout._addSidebarActions(removal, { code: 'public' });
  assert.equal(removal.querySelector('[data-habitat-row-action="members"]').getAttribute('aria-label'), 'context_menu.channel.manage_members');
});

test('join handles code refusal, rotation and the two server invite receipts', () => {
  const a = channelDialog({ canCreate: false });
  const submitted = [];
  a.socket.on('join-channel', ({ code }) => submitted.push(code));
  a.socket.emit('error-msg', 'Message not found');
  a.code.value = 'deadbeef';
  a.join.fire('submit');
  assert.equal(a.join.querySelector('[type="submit"]').textContent, 'Joining…');
  a.socket.emit('user-joined', { user: { id: 23 }, channelCode: 'another' });
  assert.ok(!a.dialog.hidden);
  a.socket.emit('error-msg', 'Invalid channel code. Double-check it');
  assert.equal(a.join.querySelector('[role="alert"]').textContent, 'Invalid channel code. Double-check it');
  assert.deepEqual(a.toasts, [{ msg: 'Message not found', type: 'error' }]);
  assert.equal(a.doc.activeElement, a.code);
  assert.equal(a.code.value, 'deadbeef');
  a.join.fire('submit');
  // A role-gated joiner receives only the private receipt with the rotated code.
  a.socket.emit('channel-joined', { code: 'feedcafe' });
  assert.ok(a.dialog.hidden);
  for (const [event, receipt] of [['toast', { message: 'Invite accepted: joined 2 channels', type: 'success' }],
    ['error-msg', 'Server code accepted: joined 1 channel']]) {
    a.add.click();
    a.code.value = 'cafefeed';
    a.join.fire('submit');
    a.socket.emit(event, receipt);
    assert.ok(a.dialog.hidden);
  }
  assert.deepEqual(submitted, ['deadbeef', 'deadbeef', 'cafefeed', 'cafefeed']);
  a.plugin.stop();
});

test('disengaging mid-request returns the original draft, controls and native Enter handler', () => {
  const a = channelDialog({ prepare(byId, haven) {
    byId('new-channel-template').value = 'b:announcements';
    haven._applyChannelTemplate('b:announcements');
    byId('new-channel-name').value = 'sidebar draft';
    byId('new-channel-topic').value = 'sidebar topic';
  } });
  assert.equal(a.name.value, '');
  const submitted = [];
  a.socket.on('create-channel', data => submitted.push(data));
  a.name.value = 'dialog draft';
  a.name.fire('keydown', { key: 'Enter' });
  a.create.fire('submit'); // The browser's implicit submit follows the keydown.
  assert.equal(submitted.length, 1);
  a.plugin._disengage();
  assert.equal(snapshot(a.doc.documentElement), a.before);
  assert.equal(a.byId('new-channel-name'), a.name);
  assert.equal(a.name.value, 'sidebar draft');
  assert.equal(a.byId('new-channel-topic').value, 'sidebar topic');
  assert.equal(a.byId('new-channel-template').value, 'b:announcements');
  assert.equal(window.app._habitatAddError, undefined);
  a.socket.emit('error-msg', 'Failed to create channel');
  assert.deepEqual(a.toasts.at(-1), { msg: 'Failed to create channel', type: 'error' });
  a.name.fire('keydown', { key: 'Enter' });
  assert.equal(submitted.length, 2);
  assert.equal(submitted[1].announcement, true);
  assert.equal(a.name.value, '');
  a.plugin.stop();
});

test('a dismissed submission cannot close a fresh opening and a lost connection allows retry', () => {
  const a = channelDialog();
  a.name.value = 'studio';
  a.create.fire('submit');
  const cancel = a.create.querySelector('footer [type="button"]');
  cancel.click();
  assert.equal(a.doc.activeElement, a.add);
  a.add.click();
  assert.equal(a.name.value, '');
  a.socket.emit('channel-created', { name: 'studio', created_by: 17 });
  assert.ok(!a.dialog.hidden);
  a.name.value = 'next';
  a.create.fire('submit');
  a.socket.emit('disconnect');
  assert.ok(!a.dialog.hidden && !a.create.querySelector('[type="submit"]').disabled);
  assert.equal(a.doc.activeElement, a.name);
  assert.equal(a.name.value, 'next');
  a.plugin.stop();
});

test('the server menu temporary shortcut opens a voice room with expiry options for channel creators', () => {
  const a = channelDialog();
  a.doc.fire('keydown', { key: 'Escape' });
  const action = a.byId('habitat-temp-channel-action');
  const trigger = a.doc.querySelector('[data-habitat-menu-button]');
  const menu = a.byId(trigger.getAttribute('aria-controls'));
  assert.ok(menu.contains(action));
  const shortcut = el(a.doc, 'button', { class: 'temp-channel-create-btn', title: 'Create Temporary Voice Channel' });
  a.byId('channel-list').appendChild(shortcut);
  trigger.click();
  assert.equal(action.hidden, false);
  assert.equal(action.getAttribute('data-habitat-label'), shortcut.title);
  assert.ok(action.querySelector('[data-habitat-mark="clock"]'));
  action.click();
  menu.fire('click', { target: action });
  assert.ok(menu.hidden);
  assert.ok(!a.dialog.hidden && !a.create.hidden);
  assert.equal(a.byId('new-channel-template').value, 'b:voice_room');
  assert.equal(a.byId('new-channel-text').checked, false);
  assert.equal(a.byId('new-channel-voice').checked, true);
  assert.ok(!a.byId('habitat-channel-options').hidden && a.byId('new-channel-temporary').checked);
  assert.equal(a.byId('temp-channel-duration-row').style.display, '');
  assert.equal(a.doc.activeElement, a.name);
  a.doc.fire('keydown', { key: 'Escape' });
  assert.equal(a.doc.activeElement, trigger);
  a.plugin.stop();
});

test('the server menu follows the current temporary permission and forwards temp-only members to Haven', () => {
  const a = channelDialog({ canCreate: false });
  a.doc.fire('keydown', { key: 'Escape' });
  const action = a.byId('habitat-temp-channel-action');
  const trigger = a.doc.querySelector('[data-habitat-menu-button]');
  const menu = a.byId(trigger.getAttribute('aria-controls'));
  trigger.click();
  assert.ok(action.hidden);
  const shortcut = el(a.doc, 'button', { class: 'temp-channel-create-btn', title: 'Geçici sesli kanal oluştur' });
  const list = a.byId('channel-list');
  list.appendChild(shortcut);
  trigger.click();
  trigger.click();
  assert.equal(action.hidden, false);
  assert.equal(action.getAttribute('data-habitat-label'), shortcut.title);
  const redrawn = shortcut.cloneNode(true);
  let opens = 0;
  redrawn.addEventListener('click', () => { opens++; });
  list.replaceChildren(redrawn);
  action.click();
  menu.fire('click', { target: action });
  assert.equal(opens, 1);
  assert.ok(menu.hidden);
  assert.equal(a.dialog.hidden, true);
  assert.equal(a.doc.activeElement, trigger);
  trigger.click();
  redrawn.remove();
  action.click();
  assert.equal(opens, 1, 'revocation while the menu is open prevents the action');
  assert.match(HabitatLayout.CSS, /html\[data-habitat-layout\] #channel-list > \.temp-channel-create-btn \{[^}]*position: absolute;[^}]*visibility: hidden;/);
  a.plugin.stop();
});

test('in a call, mute and deafen show beside the account, and go again afterwards', () => {
  const app = buildApp();
  const root = app.doc.documentElement;
  const plugin = new HabitatLayout();
  plugin.start();
  assert.equal(root.hasAttribute('data-habitat-in-voice'), false, 'no call yet');

  app.call(true);
  assert.ok(root.hasAttribute('data-habitat-in-voice'));
  const tools = app.account.querySelector('[data-habitat-tools]');
  assert.ok(tools.contains(app.doc.getElementById('voice-mute-btn')), 'the real mute button is in the account bar');
  assert.ok(tools.contains(app.doc.getElementById('voice-deafen-btn')));
  // The buttons are shown by this state alone, never by rewriting the inline
  // style Haven keeps resetting on them.
  assert.match(HabitatLayout.CSS,
    /\[data-habitat-in-voice\] \[data-habitat-tools\] > :is\(#voice-mute-btn, #voice-deafen-btn\)\s*\{[^}]*display:\s*inline-flex !important/);

  app.call(false);
  assert.equal(root.hasAttribute('data-habitat-in-voice'), false, 'hanging up takes them away');
  plugin.stop();
});

test('a call that is already on when the layout starts is picked up straight away', () => {
  const app = buildApp();
  app.call(true);
  const plugin = new HabitatLayout();
  plugin.start();
  assert.ok(app.doc.documentElement.hasAttribute('data-habitat-in-voice'));
  plugin.stop();
});

test('repeated redraws of the connected voice bar leave the root attribute alone', t => {
  const { doc, call } = buildApp();
  const layout = new HabitatLayout();
  layout.start();
  const root = doc.documentElement;
  const set = t.mock.method(root, 'setAttribute');
  const remove = t.mock.method(root, 'removeAttribute');
  for (let i = 0; i < 100; i++) call(true);
  for (let i = 0; i < 100; i++) call(false);
  const writes = method => method.mock.calls.filter(({ arguments: args }) => args[0] === 'data-habitat-in-voice').length;
  assert.equal(writes(set), 1);
  assert.equal(writes(remove), 1);
  layout.stop();
});

test('switching the layout off mid-call leaves no call state or watcher behind', () => {
  const app = buildApp();
  const plugin = new HabitatLayout();
  plugin.start();
  app.call(true);
  plugin._disengage();
  assert.equal(app.doc.documentElement.hasAttribute('data-habitat-in-voice'), false);
  assert.equal(FakeMutationObserver.live.size, 0, 'the voice bar is no longer watched');
  app.call(false);
  app.call(true);
  assert.equal(app.doc.documentElement.hasAttribute('data-habitat-in-voice'), false, 'a later call no longer reaches the layout');
  plugin.stop();
});

test('the members panel keeps its own mute buttons on a phone, and drops the second copy on a desktop', () => {
  const duplicate = HabitatLayout.CSS.match(/[^{}]*\.voice-header-actions\s*\{[^}]*\}/)?.[0] || '';
  assert.match(duplicate, /html\[data-habitat-layout-desktop="1"\]\[data-habitat-in-voice\]/,
    'only the desktop shape, and only during a call');
  assert.match(duplicate, /display:\s*none/);
});

test('the members sidebar gives the roster no space, in or out of the stage', () => {
  const { doc, context, media } = buildApp();
  const roster = doc.querySelector('[data-haven-region="voice-roster"]');
  const close = el(doc, 'button', { id: 'mobile-right-close' });
  roster.appendChild(close);
  doc.body.appendChild(region(doc, 'message-area'));
  doc.body.appendChild(el(doc, 'div', { id: 'voice-active-indicator' }));
  const invite = el(doc, 'button', { id: 'right-btn-invite-popout' });
  const invitePanel = el(doc, 'div', { id: 'sidebar-invite-panel' }, [invite]);
  context.appendChild(invitePanel);
  const before = snapshot(doc.documentElement);
  const layout = new HabitatLayout();
  layout.start();
  assert.equal(roster.parentNode, context);
  assert.ok(doc.querySelector('[data-habitat-menu]').contains(invite));
  // Haven's inline gate is copied to the root instead of a document-wide :has() on style.
  const gate = () => doc.documentElement.getAttribute('data-habitat-invite');
  assert.equal(gate(), null);
  invitePanel.style.display = 'none';
  FakeMutationObserver.notify(invitePanel);
  assert.equal(gate(), 'gated');
  invitePanel.style.display = 'block';
  FakeMutationObserver.notify(invitePanel);
  assert.equal(gate(), 'open');
  const css = HabitatLayout.CSS;
  assert.match(css, /html\[data-habitat-layout\]\[data-habitat-invite="gated"\] \[data-habitat-menu\] > #right-btn-invite-popout,/);
  assert.match(css, /html\[data-habitat-invite="open"\] #right-sidebar #user-search-wrap\[style\*="none"\]/);
  assert.match(css, /html\[data-habitat-layout\] \[data-haven-region="context-sidebar"\] > \[data-haven-region="voice-roster"\],[^{}]*\[data-habitat-roster-home\][^{}]*\{ display: none;/);
  doc.querySelector('[data-habitat-call-view]').fire('click');
  assert.equal(roster.parentNode, doc.querySelector('[data-habitat-call-stage]'));
  assert.equal(close.parentNode, roster);
  assert.deepEqual(context.querySelector('[data-habitat-roster-home]').children, []);
  media.set(false);
  assert.ok(doc.querySelector('[data-habitat-menu="server"]').contains(invite));
  doc.querySelector('[data-habitat-call-view]').fire('click');
  assert.equal(close.parentNode, roster, 'the unused native close button stays with its roster');
  layout.stop();
  assert.equal(snapshot(doc.documentElement), before);
});

test('the call view restores the live roster with its native close button on leave or layout change', () => {
  const { doc, context } = buildApp({ desktop: false, phone: true });
  const area = region(doc, 'message-area');
  const indicator = el(doc, 'div', { id: 'voice-active-indicator' });
  const close = el(doc, 'button', { id: 'mobile-right-close' });
  const roster = doc.querySelector('[data-haven-region="voice-roster"]');
  roster.appendChild(close);
  doc.body.appendChild(area);
  doc.body.appendChild(indicator);
  indicator.style.display = 'none';
  const before = snapshot(doc.body);
  const layout = new HabitatLayout();
  layout.start();
  const toggle = doc.querySelector('[data-habitat-call-view]');
  assert.ok(toggle.hidden);
  indicator.style.display = 'flex';
  FakeMutationObserver.notify(indicator);
  toggle.fire('click');
  const stage = doc.querySelector('[data-habitat-call-stage]');
  assert.equal(stage.parentNode, area);
  assert.equal(roster.parentNode, stage);
  assert.ok(roster.contains(close));
  indicator.style.display = 'none';
  FakeMutationObserver.notify(indicator);
  assert.equal(roster.parentNode, context);
  assert.equal(close.parentNode, roster);
  assert.equal(doc.querySelector('[data-habitat-call-stage]'), null, 'the empty stage leaves the page');
  indicator.style.display = 'flex';
  FakeMutationObserver.notify(indicator);
  toggle.fire('click');
  layout.stop();
  assert.equal(snapshot(doc.body), before);
});

test('on a phone the way into a text channel\'s call moves from the hidden roster block to the channel menu', () => {
  const { doc } = buildApp({ desktop: false, phone: true });
  const roster = doc.querySelector('[data-haven-region="voice-roster"]');
  const join = el(doc, 'button', { id: 'voice-join-mobile' });
  join.style.display = 'none';
  roster.appendChild(join);
  doc.body.appendChild(el(doc, 'div', { id: 'header-actions-box' }, [el(doc, 'button', { id: 'copy-code-btn' })]));
  const before = snapshot(doc.body);
  const layout = new HabitatLayout();
  layout.start();
  const menu = doc.querySelector('[data-habitat-channel-menu]');
  const quick = menu.querySelector('[data-habitat-quick-tools]');
  assert.equal(join.parentNode, quick);
  assert.equal(join.getAttribute('aria-label'), 'Join voice');
  assert.ok(menu.children.indexOf(quick) < menu.children.indexOf(menu.querySelector('[data-habitat-channel-management]')));
  assert.equal(join.style.display, 'none', 'Haven still decides when it shows');
  layout.stop();
  assert.equal(join.parentNode, roster);
  assert.equal(snapshot(doc.body), before);
});

test('on a phone the lock focuses the first encryption row still shown, or the sheet when none is', () => {
  const { doc } = buildApp({ desktop: false, phone: true });
  const lock = el(doc, 'button', { id: 'e2e-menu-btn' });
  const [verify, recover, reset] = ['e2e-verify-btn', 'e2e-recover-btn', 'e2e-reset-btn'].map(id => el(doc, 'button', { id }));
  doc.body.appendChild(el(doc, 'div', { id: 'header-actions-box' }, [lock, el(doc, 'div', { id: 'e2e-dropdown' }, [verify, recover, reset])]));
  const before = snapshot(doc.body);
  const layout = new HabitatLayout();
  layout.start();
  const details = doc.querySelector('[data-habitat-channel-tools]');
  const panel = doc.querySelector('[data-habitat-channel-menu]');
  assert.ok(panel.contains(verify));
  const open = () => {
    details.open = false;
    details.fire('toggle');
    doc.activeElement = null;
    lock.fire('click');
    assert.equal(details.open, true);
    details.fire('toggle');
    return doc.activeElement;
  };
  assert.equal(open(), verify);
  verify.hidden = true; // a group or self DM
  assert.equal(open(), recover);
  recover.style.display = 'none';
  reset.hidden = true;
  assert.equal(open(), panel, 'not an unrelated action, and never the hidden Verify row');
  assert.equal(panel.getAttribute('tabindex'), '-1');
  verify.hidden = false;
  recover.style.display = '';
  reset.hidden = false;
  layout.stop();
  assert.equal(panel.isConnected ?? false, false);
  assert.equal(snapshot(doc.body), before);
});

test('on a phone the account menu keeps mute and deafen checked for assistive technology', () => {
  const { doc } = buildApp({ desktop: false, phone: true });
  window.t = key => ({ 'voice.mute': 'Mute', 'voice.deafen': 'Deafen' })[key] || key;
  const mute = doc.getElementById('voice-mute-btn');
  const deafen = doc.getElementById('voice-deafen-btn');
  mute.setAttribute('class', 'sidebar-bottom-btn muted');
  const before = snapshot(doc.body);
  const layout = new HabitatLayout();
  layout.start();
  const menu = doc.getElementById('habitat-menu-account');
  assert.ok(menu.contains(mute) && menu.contains(deafen));
  for (const [row, name, checked] of [[mute, 'Mute', 'true'], [deafen, 'Deafen', 'false']]) {
    assert.equal(row.getAttribute('role'), 'menuitemcheckbox');
    assert.equal(row.getAttribute('aria-checked'), checked);
    // Haven's label flips to "Unmute"; a checked "Unmute" would read backwards.
    const label = doc.getElementById(row.getAttribute('aria-labelledby'));
    assert.equal(label.textContent, name);
    assert.ok(label.hidden);
  }
  mute.setAttribute('class', 'sidebar-bottom-btn');
  deafen.setAttribute('class', 'sidebar-bottom-btn muted');
  FakeMutationObserver.notify(mute);
  FakeMutationObserver.notify(deafen);
  assert.equal(mute.getAttribute('aria-checked'), 'false');
  assert.equal(deafen.getAttribute('aria-checked'), 'true');
  // Settings stays a plain menu item.
  assert.equal(doc.getElementById('open-settings-btn').getAttribute('role'), 'menuitem');
  deafen.removeAttribute('class');
  mute.setAttribute('class', 'sidebar-bottom-btn muted');
  layout.stop();
  assert.equal(snapshot(doc.body), before);
});

test('the Turkish channel sheet keeps visible captions through focus and restores the current search translation', () => {
  const { doc, phoneMedia } = buildApp({ desktop: false, phone: true, lang: 'tr' });
  const catalogs = { en: require('../public/locales/en.json'), tr: require('../public/locales/tr.json') };
  window.t = (key, params) => {
    const text = key.split('.').reduce((part, name) => part?.[name], catalogs[doc.documentElement.lang]);
    return typeof text === 'string' ? text.replace(/\{\{(\w+)\}\}/g, (_, name) => params?.[name] || '') : key;
  };
  const search = el(doc, 'button', { id: 'search-toggle-btn', 'data-i18n-title': 'header.search_messages',
    'data-i18n-aria-label': 'header.search_messages', title: window.t('header.search_messages'), 'aria-label': window.t('header.search_messages') });
  const mentions = el(doc, 'button', { id: 'thread-mentions-pill', title: '3' }, [el(doc, 'span', { id: 'thread-mentions-pill-count' })]);
  const box = el(doc, 'div', { id: 'header-actions-box' }, [search, mentions,
    ...['pinned-toggle-btn', 'threads-toggle-btn', 'gallery-toggle-btn'].map(id => el(doc, 'button', { id }))]);
  doc.body.appendChild(box);
  doc.body.appendChild(el(doc, 'div', { id: 'search-container' }));
  const layout = new HabitatLayout();
  layout.start();
  assert.deepEqual(box.querySelectorAll('[data-habitat-quick-label]').map(label => label.textContent), ['Ara', 'Sabitler', 'Alt başlıklar', 'Dosyalar']);
  assert.equal(search.title, 'Ara');
  assert.equal(box.querySelector('[data-habitat-channel-management] h4').textContent, 'Kanal ayarları');
  mentions.removeAttribute('title');
  assert.equal(mentions.querySelector('[data-habitat-mentions-label]').textContent, window.t('header.thread_mentions'));
  doc.documentElement.lang = 'en';
  phoneMedia.set(false);
  assert.equal(search.title, window.t('header.search_messages'));
  assert.equal(search.getAttribute('aria-label'), search.title);
  assert.equal(mentions.querySelector('[data-habitat-mentions-label]'), null);
  layout.stop();
});

// A call with a roster, Haven's camera and stream panels, and a stage of a known size.
function buildCall({ people = 2, width = 1000, height = 600, desktop = true, open = true, prepare } = {}) {
  const app = buildApp({ desktop, phone: !desktop });
  const { doc } = app;
  const tile = (id, name) => el(doc, 'div', { id, class: name }, [el(doc, 'video')]);
  const cameras = el(doc, 'div', { id: 'webcam-grid' });
  const shares = el(doc, 'div', { id: 'screen-share-grid' });
  const webcams = region(doc, 'webcams', [cameras]);
  const streams = region(doc, 'screen-shares', [shares]);
  const messages = region(doc, 'message-list');
  const area = region(doc, 'message-area', [webcams, streams, messages]);
  const indicator = el(doc, 'div', { id: 'voice-active-indicator' });
  const users = el(doc, 'div', { id: 'voice-users' });
  const person = (id) => el(doc, 'div', { class: 'user-item voice-user-item', 'data-user-id': String(id) },
    [el(doc, 'span', { class: 'user-item-name' })]);
  for (let id = 1; id <= people; id++) users.appendChild(person(id));
  const roster = doc.querySelector('[data-haven-region="voice-roster"]');
  roster.appendChild(users);
  doc.body.appendChild(area);
  doc.body.appendChild(indicator);
  prepare?.(app);
  globalThis.getComputedStyle = () => ({ columnGap: desktop ? '8px' : '6px', paddingLeft: '0px', paddingRight: '0px', paddingTop: '0px', paddingBottom: '0px', fontSize: '16px' });
  const before = snapshot(doc.body);
  const layout = new HabitatLayout();
  layout.start();
  if (!open) return { ...app, layout, area, indicator, users, cameras, shares, webcams, streams, tile, before };
  doc.querySelector('[data-habitat-call-view]').fire('click');
  const stage = doc.querySelector('[data-habitat-call-stage]');
  stage.clientWidth = width;
  stage.clientHeight = height;
  const settle = () => FakeMutationObserver.notify(stage);
  settle();
  const cell = (node) => node.style.getPropertyValue('grid-area');
  return { ...app, layout, area, stage, users, cameras, shares, webcams, streams, person, tile, settle, cell, before };
}

test('the stage header follows the connected room name and gives the roster its own header back', async () => {
  const { _getVoiceChannelLabel } = (await import('../public/js/modules/app-voice.js')).default;
  const { doc, stage, layout, before } = buildCall({ prepare({ doc }) {
    const header = el(doc, 'div', { class: 'voice-panel-header' }, [
      el(doc, 'h5', { class: 'panel-title' }), el(doc, 'div', { class: 'voice-header-actions' })
    ]);
    doc.querySelector('[data-haven-region="voice-roster"]').prepend(header);
    doc.body.appendChild(el(doc, 'h3', { id: 'channel-header-name' }));
    Object.assign(window.app, {
      voice: { inVoice: true, currentChannel: 'room-code' }, currentChannel: 'room-code',
      channels: [{ code: 'room-code', name: 'Ses odası' }], _getVoiceChannelLabel
    });
  } });
  try {
    const header = stage.querySelector('.voice-panel-header');
    const title = header.querySelector('[data-habitat-stage-title]');
    assert.equal(title.querySelector('[data-habitat-mark="voice"]').getAttribute('aria-hidden'), 'true');
    assert.equal(title.children[1].textContent, 'Ses odası');
    assert.ok(header.contains(stage.querySelector('[data-habitat-stage-fullscreen]')));
    assert.ok(header.contains(stage.querySelector('[data-habitat-stage-spread]')));
    const channelTitle = doc.getElementById('channel-header-name');
    channelTitle.textContent = '# # after hours';
    FakeMutationObserver.notify(channelTitle);
    assert.equal(title.children[1].textContent, '# after hours');
    channelTitle.setAttribute('data-original-text', channelTitle.textContent);
    channelTitle.textContent = '#% @x!?';
    FakeMutationObserver.notify(channelTitle);
    assert.equal(title.children[1].textContent, '# after hours', 'a header effect keeps the readable room name');
    channelTitle.removeAttribute('data-original-text');
    channelTitle.textContent = '';
    doc.querySelector('[data-habitat-call-view]').click();
    assert.equal(header.querySelector('[data-habitat-stage-bar]'), null);
    doc.querySelector('[data-habitat-call-view]').click();
    assert.equal(header.querySelector('[data-habitat-stage-title]'), title);
  } finally { layout.stop(); }
  assert.equal(snapshot(doc.body), before);
});

test('DM, voice directory and call avatars update every presence state in place', () => {
  const { doc, layout } = buildCall({ prepare({ doc, api }) {
    api.currentChannel = 'voice';
    const partner = { id: 1, username: 'Mel', avatarShape: 'diamond' };
    const list = doc.getElementById('channel-list');
    list.appendChild(el(doc, 'div', { class: 'channel-item', 'data-code': 'voice' }));
    list.appendChild(el(doc, 'div', { class: 'channel-voice-users' }, [
      el(doc, 'div', { class: 'channel-voice-user', 'data-user-id': '1', 'data-username': 'Mel' })
    ]));
    for (const code of ['dm', 'group']) {
      doc.getElementById('dm-list').appendChild(el(doc, 'div', { class: 'dm-item', 'data-code': code }));
    }
    window.t = key => require('../public/locales/en.json').app.profile[key.slice('app.profile.'.length)] || key;
    Object.assign(window.app, {
      _renderChannels() {}, _getUserColor: () => '#abc', _onlineByChannel: new Map(),
      channels: [{ code: 'dm', is_dm: true, dm_target: partner }, { code: 'group', is_dm: true, is_group: true, dm_target: partner }]
    });
  } });
  try {
    assert.equal(doc.querySelector('.dm-item[data-code="group"] .habitat-presence-dot'), null);
    const faces = ['[data-habitat-dm-avatar]', '.channel-voice-user [data-habitat-face]', '[data-habitat-call-avatar]']
      .map(selector => doc.querySelector(selector));
    const dots = faces.map(face => face.querySelector('.habitat-presence-dot'));
    // The partner saved a diamond, and every face is still a circle.
    for (const face of faces) assert.equal(face.querySelector('[data-habitat-face-art]').getAttribute('class'), 'avatar-circle');
    const enlarge = faces[2].parentNode.querySelector('button[data-habitat-enlarge]');
    assert.equal(doc.getElementById(enlarge.getAttribute('aria-describedby')), dots[2]);
    for (const [status, online, self, expected] of [
      ['online', true, false, 'online'], ['away', true, false, 'away'], ['dnd', true, false, 'dnd'],
      ['away', false, false, 'offline'], ['invisible', true, false, 'offline'], ['invisible', true, true, 'invisible']
    ]) {
      const app = window.app;
      app.user = { id: self ? 1 : 7 };
      app.socket = { connected: true };
      app.userStatus = status;
      for (const code of ['dm', 'voice']) {
        app._onlineByChannel.set(code, [{ id: 1, online, status, avatarShape: 'diamond' }]);
        doc.fire('haven:presence-change', { detail: { channelCode: code } });
      }
      for (const [i, dot] of dots.entries()) {
        assert.equal(faces[i].querySelector('.habitat-presence-dot'), dot);
        assert.equal(dot.getAttribute('class'), 'habitat-presence-dot ' + expected);
        assert.equal(dot.getAttribute('role'), 'img');
        assert.equal(dot.getAttribute('aria-label'), require('../public/locales/en.json').app.profile[expected]);
      }
    }
  } finally { layout.stop(); }
});

test('the stage grid picks the largest tiles that fit everyone on one screen', () => {
  const grid = (count, width, height) => HabitatLayout.stageGrid(count, width, height, width < 480 ? 6 : 8, 0, width < 480 ? 4 / 3 : 16 / 9);
  assert.deepEqual([grid(1, 1000, 600).cols, grid(1, 1000, 600).rows], [1, 1]);
  assert.deepEqual([grid(2, 1200, 500).cols, grid(2, 1200, 500).rows], [2, 1], 'two people on a wide screen sit side by side');
  assert.deepEqual([grid(2, 360, 700).cols, grid(2, 360, 700).rows], [1, 2], 'and one above the other on a phone');
  assert.equal(grid(3, 856, 788).cols, 2, 'three landscape tiles use two columns within ten percent of the widest fit');
  assert.deepEqual(grid(0, 856, 788), { cols: 1, rows: 1, width: 0, height: 0 });
  assert.equal(grid(8, 1400, 700).cols, 3, 'three 405px tiles fit across at this height');
  assert.equal(grid(8, 1400, 500).cols, 4, 'a shorter stage fits two rows of four');
  for (const [count, width, height] of [[1, 360, 640], [5, 360, 640], [9, 1000, 600], [16, 1000, 600], [25, 360, 640], [8, 1400, 700]]) {
    const fit = grid(count, width, height);
    const gap = width < 480 ? 6 : 8;
    assert.ok(fit.cols * fit.rows >= count, `${count} tiles have a cell each`);
    assert.ok(fit.cols * fit.width + (fit.cols - 1) * gap <= width + 0.01, `${count} tiles fit the width`);
    assert.ok(fit.rows * fit.height + (fit.rows - 1) * gap <= height + 0.01, `${count} tiles fit the height`);
    const ratio = fit.width / fit.height;
    assert.ok(ratio >= 4 / 3 - 0.01 && ratio <= 16 / 9 + 0.01, `${count} tiles keep a picture shape`);
    if (width >= 480) assert.ok(Math.abs(ratio - 16 / 9) < 0.0001);
  }
  const strip = HabitatLayout.stageGrid(6, 375, 120, 6, 1);
  assert.equal(strip.rows, 1, 'the strip under a shared screen stays one row');
  assert.ok(Math.abs(strip.width / strip.height - 16 / 9) < 0.0001);
  for (const width of [375, 800, 1440]) {
    const { stage, layout } = buildCall({ people: 5, width, height: 500, desktop: width > 900 });
    const size = key => parseFloat(stage.style.getPropertyValue('--hb-tile-' + key));
    assert.ok(Math.abs(size('w') / size('h') - (width < 480 ? 4 / 3 : 16 / 9)) < 0.001);
    layout.stop();
  }
});

test('an unwatched share uses the real LIVE badge, keeps its keyboard action, and gives Haven its attributes back', () => {
  const { doc, stage, users, shares, tile, settle, layout } = buildCall();
  const row = users.children[0];
  window.app = { ...window.app, user: { id: 2 } };
  const native = { class: 'voice-stream-badge live', role: 'note', tabindex: '-1', 'aria-label': 'Native badge' };
  const badge = el(doc, 'span', native);
  row.appendChild(badge);
  const myBadge = el(doc, 'span', native);
  users.children[1].appendChild(myBadge);
  const dot = el(doc, 'span', { class: 'voice-live-dot', 'aria-hidden': 'true' });
  myBadge.appendChild(dot);
  const original = snapshot(badge);
  let watches = 0;
  badge.addEventListener('click', () => watches++);
  settle();
  assert.ok(row.hasAttribute('data-habitat-offer'));
  assert.equal(badge.getAttribute('role'), 'button');
  assert.equal(badge.getAttribute('tabindex'), '0');
  assert.equal(badge.getAttribute('aria-label'), 'Watch stream');
  assert.equal(badge.getAttribute('data-habitat-watch-label'), 'Watch stream');
  assert.equal(myBadge.getAttribute('role'), 'note');
  assert.equal(dot.getAttribute('aria-label'), 'LIVE');
  assert.equal(dot.getAttribute('aria-hidden'), 'false');
  badge.focus();
  doc.fire('focusin', { target: badge });
  for (const key of ['Enter', ' ']) assert.ok(stage.fire('keydown', { key, target: badge }).defaultPrevented);
  stage.fire('keydown', { key: ' ', target: badge, repeat: true });
  assert.equal(watches, 2);
  assert.ok(!stage.hasAttribute('data-habitat-focus'), 'accepting the offer does not enlarge the person');
  const share = tile('screen-tile-1', 'screen-share-tile');
  const plate = el(doc, 'div', { class: 'screen-share-tile-label' });
  share.appendChild(plate);
  shares.appendChild(share);
  settle();
  assert.ok(!row.hasAttribute('data-habitat-offer'));
  assert.equal(snapshot(badge), original);
  assert.equal(doc.activeElement, share.querySelector('[data-habitat-enlarge]'), 'the live picture receives keyboard focus');
  assert.equal(plate.getAttribute('data-habitat-live'), 'LIVE');
  share.setAttribute('data-hidden', 'true');
  settle();
  assert.ok(row.hasAttribute('data-habitat-offer'));
  assert.ok(!plate.hasAttribute('data-habitat-live'));
  badge.focus();
  doc.fire('focusin', { target: badge });
  const replacement = el(doc, 'span', native);
  badge.remove();
  doc.activeElement = doc.body;
  row.appendChild(replacement);
  settle();
  assert.equal(snapshot(badge), original, 'a removed badge is restored too');
  assert.equal(replacement.getAttribute('tabindex'), '0');
  assert.equal(doc.activeElement, replacement, 'a roster redraw preserves the focused offer for this person');
  layout._disengage();
  assert.equal(snapshot(replacement), original);
  assert.ok(!row.hasAttribute('data-habitat-offer'));
  layout.stop();
});

test('the camera and its separately placed menu share pointer and keyboard visibility', () => {
  const { stage, cameras, users, tile, settle, layout } = buildCall();
  const camera = tile('webcam-tile-2', 'webcam-tile');
  cameras.appendChild(camera);
  settle();
  const row = users.children[1];
  stage.fire('pointerover', { target: camera.querySelector('video') });
  assert.ok(row.hasAttribute('data-habitat-camera-active'));
  assert.ok(!users.children[0].hasAttribute('data-habitat-camera-active'));
  stage.fire('focusin', { target: camera });
  stage.fire('pointerout', { target: camera });
  assert.ok(row.hasAttribute('data-habitat-camera-active'), 'keyboard focus keeps the menu visible');
  stage.fire('focusout', { target: camera });
  assert.ok(!row.hasAttribute('data-habitat-camera-active'));
  layout.stop();
});

test('the participants toggle frees the entire focus area and returns every native tile to its strip', () => {
  const { stage, users, shares, cameras, tile, settle, layout } = buildCall();
  const toggle = stage.querySelector('[data-habitat-strip-toggle]');
  assert.ok(toggle.hidden);
  const screen = tile('screen-tile-2', 'screen-share-tile');
  const camera = tile('webcam-tile-1', 'webcam-tile');
  shares.appendChild(screen);
  cameras.appendChild(camera);
  settle();
  const height = parseFloat(screen.style.getPropertyValue('height'));
  assert.ok(!toggle.hidden);
  assert.equal(toggle.getAttribute('aria-label'), 'Show participants');
  toggle.click();
  assert.equal(toggle.getAttribute('aria-pressed'), 'false');
  assert.ok(parseFloat(screen.style.getPropertyValue('height')) > height);
  assert.ok(stage.hasAttribute('data-habitat-strip-collapsed'));
  for (const part of [camera, ...users.children]) assert.ok(part.hasAttribute('data-habitat-strip-hidden'));
  assert.ok(!screen.hasAttribute('data-habitat-strip-hidden'));
  toggle.click();
  assert.equal(parseFloat(screen.style.getPropertyValue('height')), height);
  for (const part of [camera, ...users.children]) assert.ok(!part.hasAttribute('data-habitat-strip-hidden'));
  stage.clientWidth = 420;
  settle();
  assert.ok(toggle.hasAttribute('data-habitat-strip-in-header'), 'the toggle clears the wide dock in a narrow desktop conversation');
  toggle.click();
  toggle.focus();
  assert.ok(window.fire('keydown', { key: 'Escape', target: toggle }).defaultPrevented);
  assert.ok(toggle.hidden && !stage.hasAttribute('data-habitat-focus') && !camera.hasAttribute('data-habitat-strip-hidden'));
  layout.stop();
});

test('a click made alone does not send that tile to the large spot when someone joins', () => {
  const { stage, users, person, settle, layout } = buildCall({ people: 1 });
  const [me] = users.querySelectorAll('.voice-user-item');
  stage.fire('click', { target: me });
  assert.ok(!stage.hasAttribute('data-habitat-focus'));
  users.appendChild(person(2));
  settle();
  assert.ok(!stage.hasAttribute('data-habitat-focus'), 'two people share the grid');
  assert.ok(!me.hasAttribute('data-habitat-focused'));
  layout.stop();
});

test('Escape returns an enlarged tile to the grid from the tile, its button, the stage, body and document', () => {
  const { doc, stage, users, layout } = buildCall();
  const person = users.children[0];
  const enlarge = person.querySelector('[data-habitat-enlarge]');
  assert.equal(stage.getAttribute('tabindex'), '-1', 'the stage accepts programmatic focus without a Tab stop');
  assert.ok(window.captured.has('keydown'), 'the stage runs before Haven’s document capture shortcuts');
  for (const target of [person, enlarge, stage, doc.body, doc]) {
    stage.fire('click', { target: person });
    (target === doc ? doc.body : target).focus();
    assert.ok(stage.hasAttribute('data-habitat-focus'));
    assert.ok(window.fire('keydown', { key: 'Escape', target }).immediate);
    assert.ok(!stage.hasAttribute('data-habitat-focus'));
    assert.equal(enlarge.getAttribute('aria-pressed'), 'false');
  }
  stage.fire('click', { target: person });
  for (const modifier of ['shiftKey', 'ctrlKey', 'altKey', 'metaKey']) {
    assert.ok(!window.fire('keydown', { key: 'Escape', target: doc, [modifier]: true }).immediate);
    assert.ok(stage.hasAttribute('data-habitat-focus'));
  }
  layout._disengage(false);
  assert.equal(doc.querySelector('[data-habitat-call-stage]'), null);
  assert.equal(window.listeners.get('keydown').size, 0);
  layout.stop();
});

test('Escape closes call menus and native popovers before the grid, then resumes the conversation shortcuts', () => {
  const { doc, area, stage, users, layout } = buildCall({ prepare({ doc }) {
    const ui = fs.readFileSync(path.join(ROOT, 'public/js/modules/app-ui.js'), 'utf8').replace(/^import .*;$/mg, '');
    const app = Function(ui.replace('export default', 'return'))();
    app.currentChannel = 'voice';
    app._closeThread = () => doc.getElementById('thread-panel').remove();
    app._jumpToLatest = () => assert.fail('jumped to chat under the call');
    app._searchClose = () => assert.fail('closed search under the call');
    app._bindEscapeShortcuts();
  } });
  area.setAttribute('id', 'message-area');
  const thread = el(doc, 'div', { id: 'thread-panel' });
  thread.classList = { contains: name => thread.matches('.' + name) };
  doc.body.appendChild(thread);
  const search = el(doc, 'div', { id: 'search-container' });
  doc.body.appendChild(search);
  const pins = el(doc, 'div', { id: 'pinned-panel' });
  doc.body.appendChild(pins);
  const escape = (target = doc.body) => {
    const key = { key: 'Escape', target };
    if (!window.fire('keydown', key).immediate) doc.fire('keydown', key);
  };
  stage.fire('click', { target: users.children[0] });
  const more = doc.querySelector('[data-habitat-call-more]');
  const menu = doc.getElementById('habitat-menu-call');
  more.click();
  escape(doc);
  assert.ok(menu.hidden && stage.hasAttribute('data-habitat-focus'));
  assert.equal(doc.activeElement, more);
  const picker = el(doc, 'div', { id: 'status-picker' });
  doc.body.appendChild(picker);
  doc.body.focus();
  escape();
  assert.equal(picker.style.display, 'none');
  assert.ok(stage.hasAttribute('data-habitat-focus'));
  const settings = doc.querySelector('[data-haven-region="voice-settings"]');
  settings.setAttribute('id', 'voice-settings-panel');
  const toggle = el(doc, 'button', { id: 'voice-settings-toggle' });
  toggle.addEventListener('click', () => { settings.style.display = 'none'; });
  stage.appendChild(toggle);
  for (const target of [doc.body, settings.querySelector('[data-habitat-close-settings]')]) {
    settings.style.display = '';
    target.focus();
    escape(target);
    assert.equal(settings.style.display, 'none');
    assert.equal(doc.activeElement, more);
    assert.ok(stage.hasAttribute('data-habitat-focus'));
  }
  escape();
  assert.ok(!stage.hasAttribute('data-habitat-focus'));
  assert.ok(doc.body.contains(thread) && doc.body.contains(search));
  search.remove();
  pins.remove();
  escape(doc);
  assert.ok(!doc.body.contains(thread));
  layout.stop();
});

test('the call stage gives every person one cell and centres a short last row', () => {
  const { stage, users, cell, layout } = buildCall({ people: 5, width: 1200 });
  assert.equal(stage.style.getPropertyValue('--hb-focused-h'), '');
  assert.equal(stage.style.getPropertyValue('--hb-stage-cols'), '6', 'three people a row, two half columns each');
  const rows = users.querySelectorAll('.voice-user-item');
  assert.deepEqual(rows.map(cell), [
    '1 / 1 / span 1 / span 2', '1 / 3 / span 1 / span 2', '1 / 5 / span 1 / span 2',
    '2 / 2 / span 1 / span 2', '2 / 4 / span 1 / span 2'
  ]);
  assert.ok(!stage.hasAttribute('data-habitat-focus'));
  layout.stop();
});

test('a camera fills its owner\'s tile, and a screen share takes the large spot until it is put back', () => {
  const { doc, stage, area, users, cameras, shares, webcams, streams, tile, settle, cell, layout, before } = buildCall({ people: 3 });
  assert.equal(webcams.parentNode, stage, 'Haven\'s panels dissolve into the stage');
  assert.equal(streams.parentNode, stage);
  const [first, second] = users.querySelectorAll('.voice-user-item');
  const camera = tile('webcam-tile-2', 'webcam-tile');
  cameras.appendChild(camera);
  settle();
  assert.equal(cell(camera), cell(second), 'the picture and the person share a cell');
  assert.ok(second.hasAttribute('data-habitat-on-camera'));
  assert.ok(camera.hasAttribute('data-habitat-paired'));
  assert.ok(!first.hasAttribute('data-habitat-on-camera'));

  const share = tile('screen-tile-1', 'screen-share-tile');
  shares.appendChild(share);
  settle();
  assert.ok(stage.hasAttribute('data-habitat-focus'));
  assert.ok(share.hasAttribute('data-habitat-focused'));
  assert.equal(cell(share), '', 'the large tile is not in the strip');
  assert.equal(stage.style.getPropertyValue('--hb-stage-cols'), '6', 'three people in one row beneath');
  assert.equal(cell(camera), '1 / 3 / span 1 / span 2');

  // A share the viewer closed is hidden by Haven, not removed.
  share.setAttribute('data-hidden', 'true');
  settle();
  assert.ok(!stage.hasAttribute('data-habitat-focus'));
  share.removeAttribute('data-hidden');
  settle();
  assert.ok(share.hasAttribute('data-habitat-focused'));

  // A click on the large tile returns to the grid, and it stays there.
  stage.fire('click', { target: share });
  assert.ok(!stage.hasAttribute('data-habitat-focus'));
  assert.equal(cell(share), '1 / 1 / span 1 / span 2');
  settle();
  assert.ok(!stage.hasAttribute('data-habitat-focus'), 'the member\'s choice outlasts a redraw');
  // A click on a person enlarges them; a click on a button inside a tile does not.
  stage.fire('click', { target: first });
  assert.ok(first.hasAttribute('data-habitat-focused'));
  const menu = el(doc, 'button');
  second.appendChild(menu);
  stage.fire('click', { target: menu });
  assert.ok(first.hasAttribute('data-habitat-focused'));
  assert.ok(stage.fire('dblclick', { target: camera }).stopped, 'Haven\'s own enlarge stays out of the stage');
  assert.ok(stage.captured.has('dblclick'));

  // A screen popped out into its own window keeps a place in the row only.
  stage.fire('click', { target: share });
  assert.ok(share.hasAttribute('data-habitat-focused'));
  share.setAttribute('class', 'screen-share-tile stream-popped-out');
  settle();
  assert.ok(!share.hasAttribute('data-habitat-focused'), 'a placeholder never takes the large spot');
  assert.notEqual(cell(share), '');
  share.setAttribute('class', 'screen-share-tile');
  stage.fire('click', { target: first });
  settle();

  // A second shared screen waits in the row until it is asked for.
  const spread = stage.querySelector('[data-habitat-stage-spread]');
  assert.ok(spread.hidden, 'one screen needs no choice');
  stage.fire('click', { target: share });
  assert.ok(share.hasAttribute('data-habitat-focused'));
  const otherScreen = tile('screen-tile-3', 'screen-share-tile');
  shares.appendChild(otherScreen);
  settle();
  assert.ok(!spread.hidden);
  assert.ok(share.hasAttribute('data-habitat-focused'));
  assert.ok(!otherScreen.hasAttribute('data-habitat-focused'), 'the first screen keeps the large spot');
  assert.notEqual(cell(otherScreen), '', 'the newcomer joins the row');
  spread.fire('click');
  assert.equal(spread.getAttribute('aria-pressed'), 'true');
  assert.ok(share.hasAttribute('data-habitat-focused') && otherScreen.hasAttribute('data-habitat-focused'), 'both, on request');
  assert.notEqual(share.style.getPropertyValue('left'), otherScreen.style.getPropertyValue('left'));
  assert.equal(share.style.getPropertyValue('top'), otherScreen.style.getPropertyValue('top'), 'landscape spread puts both pictures side by side');
  stage.fire('click', { target: otherScreen });
  assert.ok(otherScreen.hasAttribute('data-habitat-focused') && !share.hasAttribute('data-habitat-focused'), 'a click keeps the one clicked');
  assert.equal(share.style.getPropertyValue('width'), '', 'a tile back in the row gives up its large size');
  assert.equal(spread.getAttribute('aria-pressed'), 'false');
  otherScreen.remove();
  settle();
  assert.ok(spread.hidden);
  stage.fire('click', { target: first });
  const gridButton = stage.querySelector('[data-habitat-stage-grid]');
  assert.equal(gridButton.hidden, false);
  gridButton.fire('click');
  assert.ok(gridButton.hidden);
  assert.ok(!stage.hasAttribute('data-habitat-focus'));

  // Leaving: Haven's tiles go, then the layout hands everything back.
  menu.remove();
  camera.remove();
  share.remove();
  layout.stop();
  assert.equal(webcams.parentNode, area);
  assert.equal(streams.parentNode, area);
  assert.equal(snapshot(doc.body), before);
  for (const row of users.querySelectorAll('.voice-user-item')) assert.equal(cell(row), '');
});

test('a camera or a shared screen opens the stage by itself, once per call', () => {
  const { doc, area, indicator, shares, streams, tile, layout, before } = buildCall({ open: false });
  const toggle = doc.querySelector('[data-habitat-call-view]');
  const open = () => doc.querySelector('[data-habitat-call-stage]')?.parentNode === area;
  assert.ok(!open(), 'a call with voices only stays in the roster');
  const share = tile('screen-tile-2', 'screen-share-tile');
  shares.appendChild(share);
  FakeMutationObserver.notify(streams);
  assert.ok(open(), 'Haven\'s stacked panels are never the first thing shown');
  assert.equal(toggle.getAttribute('aria-pressed'), 'true');
  // Closed by hand, it stays closed for the rest of the call.
  toggle.fire('click');
  shares.appendChild(tile('screen-tile-3', 'screen-share-tile'));
  FakeMutationObserver.notify(streams);
  assert.ok(!open());
  // The next call starts fresh.
  indicator.style.display = 'none';
  FakeMutationObserver.notify(indicator);
  indicator.style.display = 'flex';
  FakeMutationObserver.notify(indicator);
  assert.ok(open(), 'screens already shared when the call is joined open it too');
  for (const node of [...shares.children]) node.remove();
  layout.stop();
  assert.equal(snapshot(doc.body), before);
  assert.equal(FakeMutationObserver.live.size, 0);
});

test('leaving a video call for chat or a DM shows one return bar at every layout width', async () => {
  for (const width of [1440, 800, 375]) {
    const { doc, area, webcams, streams, layout, before } = buildCall({
      open: false, desktop: width > 900, prepare({ doc, phoneMedia }) {
        phoneMedia.set(width <= 768);
        const area = doc.querySelector('[data-haven-region="message-area"]');
        area.appendChild(el(doc, 'div', { id: 'reply-bar' }));
        const player = el(doc, 'div', { id: 'music-panel' }, [el(doc, 'iframe')]);
        player.style.display = 'flex';
        area.appendChild(player);
        const listen = el(doc, 'button', { id: 'voice-listen-together-btn' });
        listen.addEventListener('click', () => { player.style.display = 'flex'; });
        doc.body.appendChild(listen);
        for (const [regionName, tileClass] of [['webcams', 'webcam-tile'], ['screen-shares', 'screen-share-tile']]) {
          area.querySelector(`[data-haven-region="${regionName}"]`).appendChild(el(doc, 'div', { class: tileClass }));
        }
        Object.assign(window.app, {
          currentChannel: 'room', voice: { inVoice: true, currentChannel: 'room' },
          _getVoiceChannelLabel: () => '# Lobi', _isVoiceOnlyChannel: code => code === 'room',
          switchChannel(code) { this.currentChannel = code; }
        });
      }
    });
    const pill = area.querySelector('[data-habitat-phone-call]');
    Object.defineProperty(pill, 'isConnected', { get() { return doc.body.contains(pill); } });
    const player = doc.getElementById('music-panel');
    const frame = player.firstChild;
    for (const destination of ['text', 'dm']) {
      window.app.currentChannel = destination;
      layout._syncStage();
      assert.equal(area.querySelector('[data-habitat-call-stage]'), null);
      assert.equal(webcams.parentNode, area);
      assert.equal(streams.parentNode, area);
      assert.equal(pill.hidden, false);
      assert.equal(player.style.display, 'flex');
      assert.equal(player.firstChild, frame);
      player.style.display = 'none';
      pill.querySelector('[data-habitat-listen]').click();
      assert.equal(player.style.display, 'flex');
      pill.children[0].click();
      await new Promise(setImmediate);
      assert.equal(window.app.currentChannel, 'room');
      const stage = area.querySelector('[data-habitat-call-stage]');
      assert.ok(stage.contains(webcams) && stage.contains(streams));
      assert.equal(pill.hidden, true);
      assert.equal(player.firstChild, frame);
    }
    layout.stop();
    assert.equal(snapshot(doc.body), before);
  }
});

test('only a newcomer settles into the stage; a redraw of the others replays nothing', () => {
  const { stage, users, person, settle, layout } = buildCall({ people: 2 });
  const entering = () => users.querySelectorAll('.voice-user-item').filter(row => row.hasAttribute('data-habitat-enter'))
    .map(row => row.getAttribute('data-user-id'));
  assert.deepEqual(entering(), [], 'the people already there when the stage opens just appear');
  users.appendChild(person(3));
  settle();
  assert.deepEqual(entering(), ['3']);
  // Haven throws every row away and draws them again when anyone's state changes.
  for (const row of [...users.children]) row.remove();
  for (const id of [1, 2, 3]) users.appendChild(person(id));
  settle();
  assert.deepEqual(entering(), [], 'known faces do not enter twice');
  assert.equal(stage.querySelectorAll('[data-habitat-leave]').length, 0);
  layout.stop();
});

test('tiles glide to their new place when the grid regroups, and not when the window is resized', () => {
  const { stage, users, settle, layout } = buildCall({ people: 2 });
  const [first, second] = users.querySelectorAll('.voice-user-item');
  const glides = [];
  const seat = (row, left, top, width, height) => Object.assign(row, { offsetLeft: left, offsetTop: top, offsetWidth: width, offsetHeight: height });
  for (const row of [first, second]) row.animate = (frames, timing) => { glides.push({ row, frames, timing }); return { cancel() {} }; };
  seat(first, 0, 0, 400, 300);
  seat(second, 410, 0, 400, 300);
  settle();
  assert.equal(glides.length, 0, 'where things sit is learnt first');
  // Someone took the large spot: the second person moves under the first.
  seat(second, 0, 310, 400, 300);
  settle();
  assert.equal(glides.length, 1);
  assert.equal(glides[0].row, second);
  assert.equal(glides[0].frames[0].translate, '410px -310px', 'from where it was');
  assert.equal(glides[0].frames[1].translate, '0 0', 'to where it belongs');
  assert.ok(glides[0].timing.duration <= 250);
  settle();
  assert.equal(glides.length, 1, 'a second look at the same grid starts nothing');
  // A window being dragged narrower moves everything on every pixel.
  stage.clientWidth = 700;
  seat(first, 0, 0, 340, 255);
  seat(second, 0, 265, 340, 255);
  settle();
  assert.equal(glides.length, 1);
  layout.stop();
});

test('alone in a voice room the stage says so, and stops saying it when someone joins', () => {
  const { doc, stage, users, person, settle, layout } = buildCall({ people: 1, prepare({ doc }) {
    doc.body.appendChild(el(doc, 'div', { id: 'sidebar-invite-panel' }));
  } });
  const note = stage.querySelector('[data-habitat-alone]');
  assert.ok(note.hidden, 'a call in a text channel has the chat to look at');
  stage.setAttribute('data-habitat-voice-room', '');
  settle();
  assert.ok(!note.hidden);
  note.getBoundingClientRect = () => ({ height: 96 });
  const headerInvite = stage.querySelector('[data-habitat-stage-invite]');
  assert.ok(headerInvite.hidden);
  assert.ok(note.querySelector('button').hidden, 'no invite button without Haven\'s own');
  const real = el(doc, 'button', { id: 'right-btn-invite-popout' });
  let asked = 0;
  window.app._openInviteLinksModal = (quick, opener) => {
    assert.ok(quick);
    assert.equal(opener, asked ? headerInvite : note.querySelector('button'));
    asked++;
  };
  doc.body.appendChild(real);
  settle();
  assert.equal(stage.style.getPropertyValue('--hb-alone-height'), '6rem');
  assert.ok(headerInvite.hidden);
  assert.ok(!note.querySelector('button').hidden);
  note.querySelector('button').fire('click');
  assert.equal(asked, 1, 'the stage opens the quick invite with its real trigger');
  users.appendChild(person(2));
  settle();
  assert.ok(note.hidden);
  assert.equal(headerInvite.hidden, false);
  headerInvite.fire('click');
  assert.equal(asked, 2);
  const permission = doc.getElementById('sidebar-invite-panel');
  permission.style.display = 'none';
  FakeMutationObserver.notify(permission, [{ type: 'attributes', target: permission }]);
  assert.ok(headerInvite.hidden);
  permission.style.display = 'block';
  FakeMutationObserver.notify(permission, [{ type: 'attributes', target: permission }]);
  assert.equal(headerInvite.hidden, false);
  real.remove();
  settle();
  assert.ok(headerInvite.hidden);
  layout.stop();
});

test('a profile picture of any shape fills the stage face instead of hanging out of it', () => {
  // A grid item's percentage height has nothing definite to measure against,
  // so a tall photo kept its own height and showed as an oval over the name.
  const rule = HabitatLayout.CSS.match(/\[data-habitat-face-art\] > img\s*\{[^}]*\}/)?.[0] || '';
  assert.match(rule, /position:\s*absolute/);
  assert.match(rule, /inset:\s*0/);
  assert.match(rule, /object-fit:\s*cover/);
  assert.match(HabitatLayout.CSS, /\[data-habitat-face-art\]\s*\{[^}]*position:\s*absolute; inset: 0/, 'the shaped artwork fills the avatar');
  assert.match(HabitatLayout.CSS, /\[data-habitat-call-avatar\]\s*\{[^}]*position:\s*relative/, 'the avatar is the positioning context');
});

test('a replacement roster row keeps its participant’s drawn face until the picture or initial changes', () => {
  const { users, person, settle, layout } = buildCall();
  const first = users.children[0];
  const face = first.querySelector('[data-habitat-call-avatar]');
  assert.equal(face.dataset.habitatAvatarId, first.dataset.userId);
  const replacement = person(first.dataset.userId);
  first.remove();
  users.prepend(replacement);
  settle();
  assert.equal(replacement.querySelector('[data-habitat-call-avatar]'), face);
  replacement.querySelector('.user-item-name').textContent = 'Zeynep';
  settle();
  assert.equal(replacement.querySelector('[data-habitat-face-art]').textContent, 'Z');
  const guest = person('guest');
  guest.querySelector('.user-item-name').textContent = 'Leyla';
  users.appendChild(guest);
  settle();
  assert.equal(guest.querySelector('[data-habitat-call-avatar]').hasAttribute('data-habitat-avatar-id'), false);
  assert.equal(guest.querySelector('[data-habitat-face-art]').textContent, 'L');
  layout.stop();
});

test('the stage carries stand-ins for the call buttons on a desktop, and they press the real ones', () => {
  const { doc, stage, layout } = buildCall();
  const group = stage.querySelector('[data-habitat-stage-controls]');
  const names = group.querySelectorAll('[data-habitat-for]').map(button => button.getAttribute('data-habitat-for'));
  assert.deepEqual(names, ['voice-cam-btn', 'screen-share-btn', 'voice-mute-btn', 'voice-deafen-btn', 'voice-bar-leave-btn']);
  const mute = doc.getElementById('voice-mute-btn');
  let pressed = 0;
  mute.click = () => { pressed++; mute.setAttribute('class', 'muted'); };
  const stand = group.querySelector('[data-habitat-for="voice-mute-btn"]');
  assert.equal(stand.getAttribute('title'), 'Mute', 'named after the button it stands for');
  assert.equal(stand.getAttribute('aria-pressed'), 'false');
  stand.fire('click');
  assert.equal(pressed, 1);
  FakeMutationObserver.notify(doc.getElementById('voice-bar'));
  doc.flushFrames();
  assert.equal(stand.getAttribute('aria-pressed'), 'true', 'and shows its state');
  assert.ok(group.querySelector('[data-habitat-for="voice-cam-btn"]').hidden, 'a button the page does not have gets no stand-in');
  assert.ok(!stage.fire('click', { target: stand }).stopped);
  assert.ok(!stage.hasAttribute('data-habitat-focus'), 'pressing one does not enlarge a tile');
  layout.stop();
  assert.equal(doc.querySelector('[data-habitat-stage-controls]'), null);
});

test('the desktop dock stays put on the stage and fades only in whole-stage fullscreen, cancelling its timer on exit, close or disengage', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  t.mock.method(performance, 'now', () => Date.now());
  const { doc, stage, users, layout } = buildCall();
  const awake = 'data-habitat-controls-awake';
  const move = () => stage.fire('pointermove', { pointerType: 'mouse' });
  // On the page the dock is always shown: movement, taps and leaving change nothing.
  move();
  stage.fire('pointerdown', { pointerType: 'mouse' });
  stage.fire('pointerup', { pointerType: 'touch', target: users.children[0] });
  assert.ok(!stage.hasAttribute(awake), 'no wake state outside fullscreen');
  t.mock.timers.tick(10000);
  assert.ok(!stage.hasAttribute(awake));
  assert.match(HabitatLayout.CSS, /\[data-habitat-stage-controls\] \{[^}]*opacity: var\(--hb-dock-opacity, 1\); pointer-events: var\(--hb-dock-pointer, auto\)/);
  assert.match(HabitatLayout.CSS, /\[data-habitat-call-stage\]:is\(:fullscreen, :-webkit-full-screen\):not\(:has\(:focus-visible\), :has\(> \[data-habitat-stage-controls\]:hover\), \[data-habitat-controls-awake\], \[data-habitat-settings-open\], :has\(\[data-habitat-details-open\]\), :has\(\[data-habitat-call-more\]\[aria-expanded="true"\]\)\) \{\s*--hb-dock-opacity: 0; --hb-dock-pointer: none;\s*\}/);
  assert.doesNotMatch(HabitatLayout.CSS, /--hb-dock-clearance|translate: -50% [^;]+;[^}]*--hb-dock/);
  // Whole-stage fullscreen shows the dock, then lets it fade after 2.5 seconds.
  const full = stage.querySelector('[data-habitat-stage-fullscreen]');
  full.click();
  assert.equal(doc.fullscreenElement, stage);
  assert.ok(stage.hasAttribute(awake), 'entering fullscreen shows the dock');
  t.mock.timers.tick(2400);
  move();
  t.mock.timers.tick(2499);
  assert.ok(stage.hasAttribute(awake));
  t.mock.timers.tick(1);
  assert.ok(!stage.hasAttribute(awake));
  move();
  stage.fire('pointerleave', { pointerType: 'mouse' });
  assert.ok(!stage.hasAttribute(awake));
  stage.fire('pointermove', { pointerType: 'touch' });
  assert.ok(!stage.hasAttribute(awake));
  const person = users.children[0];
  const tap = target => stage.fire('pointerup', { pointerType: 'touch', target });
  const name = person.querySelector('.user-item-name');
  tap(name);
  assert.ok(!stage.hasAttribute(awake), 'the tile control owns this tap');
  const touch = tap(person);
  assert.ok(stage.hasAttribute(awake) && !touch.defaultPrevented && !touch.stopped);
  t.mock.timers.tick(2400);
  tap(person);
  t.mock.timers.tick(2499);
  assert.ok(stage.hasAttribute(awake), 'a new tap restarted the timer');
  t.mock.timers.tick(1);
  assert.ok(!stage.hasAttribute(awake));
  // A pointer resting on the dock never lets it fade, and a still mouse press wakes it.
  const dock = doc.querySelector('[data-habitat-stage-controls]');
  stage.fire('pointermove', { pointerType: 'mouse', target: dock.firstElementChild || dock });
  t.mock.timers.tick(5000);
  assert.ok(stage.hasAttribute(awake), 'resting on the dock');
  stage.fire('pointerleave', { pointerType: 'mouse' });
  assert.ok(!stage.hasAttribute(awake));
  stage.fire('pointerdown', { pointerType: 'mouse' });
  assert.ok(stage.hasAttribute(awake), 'a press wakes the dock');
  // Leaving fullscreen clears the state and its pending timer.
  doc.exitFullscreen();
  assert.ok(!stage.hasAttribute(awake));
  stage.setAttribute(awake, '');
  t.mock.timers.tick(3000);
  assert.ok(stage.hasAttribute(awake), 'the pending callback was cancelled on exit');
  stage.removeAttribute(awake);
  const settings = doc.querySelector('[data-haven-region="voice-settings"]');
  for (const display of ['block', 'none']) {
    settings.style.display = display;
    FakeMutationObserver.notify(settings, [{ type: 'attributes', target: settings }]);
    assert.equal(stage.hasAttribute('data-habitat-settings-open'), display === 'block');
  }
  const toggle = doc.querySelector('[data-habitat-call-view]');
  for (const close of [() => toggle.click(), () => layout._disengage()]) {
    full.click();
    move();
    close();
    assert.ok(!stage.hasAttribute(awake));
    stage.setAttribute(awake, '');
    t.mock.timers.tick(3000);
    assert.ok(stage.hasAttribute(awake), 'the pending callback was cancelled');
    stage.removeAttribute(awake);
    if (toggle.parentNode) toggle.click();
  }
  assert.equal(stage.listenerCount(), 0);
  layout.stop();
});

test('a burst of 120 pointer moves arms no timer on the page and one dock timeout in fullscreen', t => {
  const { stage, layout } = buildCall();
  const timeout = t.mock.method(globalThis, 'setTimeout');
  for (let i = 0; i < 120; i++) stage.fire('pointermove', { pointerType: 'mouse' });
  assert.equal(timeout.mock.callCount(), 0);
  stage.querySelector('[data-habitat-stage-fullscreen]').click();
  for (let i = 0; i < 120; i++) stage.fire('pointermove', { pointerType: 'mouse' });
  assert.equal(timeout.mock.callCount(), 1);
  layout.stop();
});

test('whole-call fullscreen keeps tile enlargement and leaves fullscreen tile input to Haven', () => {
  const { doc, stage, layout, cameras, tile, users, settle } = buildCall();
  const camera = tile('webcam-tile-2', 'webcam-tile');
  const nativeFull = el(doc, 'button', { class: 'stream-fullscreen-btn' });
  camera.appendChild(nativeFull);
  cameras.appendChild(camera);
  settle();
  const full = stage.querySelector('[data-habitat-stage-fullscreen]');
  assert.equal(full.hidden, false);
  assert.equal(full.getAttribute('aria-label'), 'Full screen');
  full.click();
  assert.equal(doc.fullscreenElement, stage);
  assert.equal(full.getAttribute('aria-label'), 'Exit full screen');
  assert.ok(full.querySelector('[data-habitat-mark="compress"]'));
  assert.ok(stage.contains(doc.getElementById('habitat-menu-call')));
  stage.fire('click', { target: camera });
  assert.ok(camera.hasAttribute('data-habitat-focused'));
  assert.ok(window.fire('keydown', { target: camera, key: 'Escape' }).defaultPrevented);
  assert.ok(!stage.hasAttribute('data-habitat-focus'));
  stage.fire('keydown', { target: users.children[0].querySelector('[data-habitat-enlarge]'), key: ' ' });
  assert.ok(users.children[0].hasAttribute('data-habitat-focused'));
  stage.fire('click', { target: nativeFull });
  assert.equal(doc.fullscreenElement, camera);
  assert.equal(stage.fire('dblclick', { target: camera }).stopped, false);
  stage.fire('click', { target: camera });
  assert.ok(!stage.fire('keydown', { target: camera, key: 'Enter' }).defaultPrevented);
  assert.ok(users.children[0].hasAttribute('data-habitat-focused'), 'tile fullscreen kept its own click and key handlers');
  doc.exitFullscreen();
  full.click();
  full.click();
  assert.equal(doc.fullscreenElement, null);
  assert.ok(full.querySelector('[data-habitat-mark="expand"]'));
  layout.stop();
});

test('toasts follow whole-stage fullscreen and return to their original sibling on exit or disengage', t => {
  let finishExit;
  t.mock.method(FakeDocument.prototype, 'exitFullscreen', function () {
    return new Promise(resolve => {
      finishExit = () => {
        this.fullscreenElement = null;
        this.fire('fullscreenchange');
        resolve();
      };
    });
  });
  for (const desktop of [true, false]) {
    const { doc, stage, layout, users, before } = buildCall({ desktop });
    const alert = el(doc, 'div', { role: 'alert' });
    const toast = el(doc, 'div', { id: 'toast-container' }, [alert]);
    const next = el(doc, 'div');
    const parent = el(doc, 'section', {}, [el(doc, 'div'), toast, next]);
    doc.body.appendChild(parent);
    const home = snapshot(parent);
    const full = stage.querySelector('[data-habitat-stage-fullscreen]');
    full.click();
    doc.fire('webkitfullscreenchange');
    assert.equal(toast.parentNode, stage);
    assert.equal(doc.getElementById('toast-container').firstElementChild, alert);
    users.children[0].requestFullscreen();
    assert.equal(snapshot(parent), home, 'individual tiles keep native fullscreen');
    stage.requestFullscreen();
    assert.equal(toast.parentNode, stage);
    full.click();
    finishExit();
    assert.equal(toast.parentNode, parent);
    assert.equal(toast.nextSibling, next);
    full.click();
    layout._disengage();
    assert.equal(snapshot(parent), home, 'restored before the browser delivers fullscreenchange');
    finishExit();
    assert.equal(snapshot(parent), home);
    parent.remove();
    assert.equal(snapshot(doc.body), before);
    layout.stop();
  }
});

test('compact fullscreen carries the real call row and menu, returning to the page for settings', async () => {
  const { doc, area, stage, layout, voiceControls, before } = buildCall({ desktop: false });
  const full = stage.querySelector('[data-habitat-stage-fullscreen]');
  const more = voiceControls.querySelector('[data-habitat-call-more]');
  const menu = doc.getElementById('habitat-menu-call');
  const settings = doc.querySelector('[data-haven-region="voice-settings"]');
  const mute = doc.getElementById('voice-mute-btn');
  let mutes = 0;
  mute.addEventListener('click', () => mutes++);
  const toggle = el(doc, 'button', { id: 'voice-settings-toggle' });
  voiceControls.appendChild(toggle);
  toggle.addEventListener('click', () => { settings.style.display = 'block'; });
  full.click();
  assert.ok(stage.contains(voiceControls));
  assert.equal(more.nextSibling.id, 'voice-leave-sidebar-btn');
  more.click();
  menu.fire('click', { target: menu.querySelector('[aria-label="Mute"]') });
  assert.equal(mutes, 1, 'the native mic is reachable with sidebar-only audio controls');
  assert.equal(doc.fullscreenElement, stage);
  more.click();
  const item = menu.querySelector('[aria-label="Voice settings"]');
  assert.ok(stage.contains(item));
  menu.fire('click', { target: item });
  await new Promise(setImmediate);
  assert.equal(doc.fullscreenElement, null);
  assert.equal(voiceControls.parentNode, area);
  assert.equal(menu.parentNode, doc.body);
  assert.equal(doc.activeElement, settings.querySelector('[data-habitat-close-settings]'));
  toggle.remove();
  settings.style.removeProperty('display');
  full.click();
  layout._disengage();
  assert.equal(doc.fullscreenElement, null);
  assert.equal(snapshot(doc.body), before);
  layout.stop();
});

test('the stage mirrors native and ARIA availability, including a replacement source', () => {
  const { doc, stage, layout } = buildCall();
  const proxy = stage.querySelector('[data-habitat-for="voice-mute-btn"]');
  const source = doc.getElementById('voice-mute-btn');
  const tools = source.parentNode;
  let clicks = 0;
  source.click = () => clicks++;
  source.disabled = true;
  FakeMutationObserver.notify(tools);
  doc.flushFrames();
  proxy.fire('click');
  assert.equal(proxy.disabled, true);
  source.disabled = false;
  source.setAttribute('aria-disabled', 'true');
  FakeMutationObserver.notify(tools);
  doc.flushFrames();
  proxy.fire('click');
  assert.equal(clicks, 0);
  assert.equal(proxy.getAttribute('aria-disabled'), 'true');
  source.removeAttribute('aria-disabled');
  source.hidden = true;
  FakeMutationObserver.notify(tools);
  doc.flushFrames();
  assert.equal(proxy.hidden, true);
  assert.equal(proxy.getAttribute('aria-disabled'), null);
  source.hidden = false;
  source.style.display = 'none';
  FakeMutationObserver.notify(tools);
  doc.flushFrames();
  assert.equal(proxy.hidden, true);
  source.remove();
  tools.appendChild(el(doc, 'button', { id: source.id, title: 'Replacement' }));
  FakeMutationObserver.notify(tools);
  doc.flushFrames();
  assert.equal(proxy.hidden, false);
  assert.ok(!proxy.disabled);
  assert.equal(proxy.getAttribute('aria-label'), 'Replacement');
  FakeMutationObserver.notify(tools);
  FakeMutationObserver.notify(tools);
  assert.equal(doc.frames.size, 1);
  layout._disengage(false);
  assert.equal(doc.frames.size, 0);
  layout.stop();
});

for (const desktop of [true, false]) {
  test('the call menu forwards native actions and restores focus and regions on ' + (desktop ? 'desktop' : 'phone'), () => {
    const { doc, stage, area, voiceControls, layout, cameras, shares, tile, settle } = buildCall({ desktop });
    const more = doc.querySelector('[data-habitat-call-more]');
    const menu = doc.getElementById('habitat-menu-call');
    assert.equal(more.parentNode, desktop ? stage.querySelector('[data-habitat-stage-controls]') : voiceControls);
    const leave = more.parentNode.children.at(-1);
    assert.equal(leave.getAttribute('data-habitat-for') || leave.id, desktop ? 'voice-bar-leave-btn' : 'voice-leave-sidebar-btn');
    assert.equal(more.nextSibling, leave);
    const settings = doc.querySelector('[data-haven-region="voice-settings"]');
    assert.equal(settings.parentNode, area);
    const hits = [];
    const action = (parent, attrs) => {
      const b = el(doc, 'button', attrs);
      parent.appendChild(b);
      b.addEventListener('click', () => hits.push(b));
      return b;
    };
    const gear = action(voiceControls, { id: 'voice-settings-toggle' });
    gear.style.display = 'none';
    settings.style.display = 'none';
    gear.addEventListener('click', () => { settings.style.display = settings.style.display === 'none' ? '' : 'none'; });
    const sound = action(voiceControls, { id: 'voice-soundboard-btn' });
    const listen = action(voiceControls, { id: 'voice-listen-together-btn' });
    if (!desktop) {
      sound.style.display = listen.style.display = 'none';
      listen.disabled = true;
      more.click();
      assert.equal(menu.querySelector('[aria-label="Listen together"]').disabled, true);
      doc.fire('keydown', { key: 'Escape' });
      listen.disabled = false;
    }
    const camera = tile('webcam-tile-1', 'webcam-tile');
    cameras.appendChild(camera);
    const label = el(doc, 'span', { class: 'webcam-tile-label' });
    label.textContent = 'Deniz';
    camera.appendChild(label);
    const pop = action(camera, { class: 'stream-popout-btn' });
    for (const id of ['a', 'b']) shares.appendChild(tile(id, 'screen-share-tile'));
    settle();
    const pick = (name, focus = more) => {
      more.click();
      const row = menu.querySelector(`[aria-label="${name}"]`);
      assert.ok(row, name);
      const [mark] = row.children;
      assert.equal(mark.getAttribute('aria-hidden'), 'true', name);
      if (name === 'Return to grid' || name === 'Show every shared screen together') {
        assert.ok(mark.hasAttribute('data-habitat-icon'), name);
      } else {
        assert.ok(mark.getAttribute('data-habitat-mark'), name);
      }
      row.focus();
      row.click();
      menu.fire('click', { target: row }); // bubble in the DOM double
      assert.ok(menu.hidden);
      assert.equal(doc.activeElement, focus);
    };
    more.click();
    assert.equal(doc.activeElement.getAttribute('aria-label'), 'Voice settings');
    assert.equal(doc.activeElement.children[0].getAttribute('data-habitat-mark'), 'gear');
    assert.equal(menu.querySelectorAll('[role="separator"]').length, 2);
    assert.equal(menu.querySelector('[aria-label="Soundboard"]').children[0].getAttribute('data-habitat-mark'), 'sliders');
    assert.equal(menu.querySelector('[aria-label="Listen together"]').children[0].getAttribute('data-habitat-mark'), 'music');
    menu.fire('keydown', { key: 'ArrowDown' });
    assert.equal(doc.activeElement.getAttribute('aria-label'), 'Connection details');
    menu.fire('keydown', { key: 'ArrowUp' });
    assert.equal(doc.activeElement.getAttribute('aria-label'), 'Voice settings');
    doc.fire('keydown', { key: 'Escape' });
    assert.ok(menu.hidden);
    assert.equal(doc.activeElement, more);
    more.click();
    doc.fire('pointerdown', { target: area });
    assert.ok(menu.hidden);
    assert.equal(doc.activeElement, more);
    const heading = settings.querySelector('[data-habitat-call-settings-heading]');
    const close = heading.querySelector('button');
    pick('Voice settings', close);
    assert.equal(settings.style.display, '');
    close.click();
    assert.equal(settings.style.display, 'none');
    assert.equal(doc.activeElement, more);
    pick('Soundboard');
    pick('Listen together');
    pick('Pop out camera for Deniz');
    camera.setAttribute('class', 'webcam-tile webcam-popped-out');
    doc.pictureInPictureElement = camera.querySelector('video');
    pick('Return camera for Deniz');
    doc.pictureInPictureElement = null;
    const overlay = el(doc, 'div', { id: 'webcam-pip-1' });
    doc.body.appendChild(overlay);
    const popIn = action(overlay, { class: 'stream-pip-popin' });
    pick('Return camera for Deniz');
    assert.deepEqual(hits, [gear, gear, sound, listen, pop, pop, popIn]);
    pick('Connection details');
    assert.ok(more.hasAttribute('data-habitat-details-open'));
    assert.equal(doc.querySelector('[data-habitat-connection]').hidden, false);
    pick('Show every shared screen together');
    assert.equal(stage.querySelector('[data-habitat-stage-spread]').getAttribute('aria-pressed'), 'true');
    pick('Return to grid');
    assert.ok(!stage.hasAttribute('data-habitat-focus'));
    more.click();
    doc.querySelector('[data-habitat-call-view]').click();
    assert.ok(menu.hidden);
    assert.ok(!area.contains(settings));
    assert.ok(!doc.body.contains(more));
    layout._disengage();
    assert.equal(doc.getElementById('habitat-menu-call'), null);
    assert.ok(voiceControls.contains(gear));
    assert.ok(!more.listenerCount());
    layout.stop();
  });
}

test('named tile groups keep one enlarge button alongside their native controls and restore on teardown', () => {
  const { doc, layout, stage, users, cameras, shares, tile, settle } = buildCall();
  users.children[0].querySelector('.user-item-name').textContent = 'Deniz';
  const camera = tile('webcam-tile-1', 'webcam-tile');
  camera.setAttribute('role', 'group');
  camera.setAttribute('tabindex', '-1');
  camera.setAttribute('aria-label', 'Original camera');
  camera.style.setProperty('width', '11rem');
  const native = el(doc, 'button');
  camera.appendChild(native);
  cameras.appendChild(camera);
  const screen = tile('screen-tile-2', 'screen-share-tile');
  shares.appendChild(screen);
  settle();
  assert.equal(camera.getAttribute('aria-label'), 'Deniz');
  assert.equal(users.children[0].querySelector('button[data-habitat-enlarge]'), null, 'the name plate adds no enlarge stop');
  for (const target of [camera, users.children[1], screen]) {
    assert.equal(target.getAttribute('role'), 'group');
    assert.ok(target.getAttribute('aria-label'));
    assert.equal(target.getAttribute('tabindex'), '-1');
    assert.equal(target.getAttribute('aria-pressed'), null);
    assert.equal(target.querySelectorAll('button[data-habitat-enlarge]').length, 1);
  }
  const enlarge = camera.querySelector('button[data-habitat-enlarge]');
  assert.equal(enlarge.getAttribute('aria-label'), 'Enlarge camera for Deniz');
  const presenceDot = users.children[0].querySelector('.habitat-presence-dot');
  assert.ok(presenceDot);
  assert.equal(doc.getElementById(enlarge.getAttribute('aria-describedby')), presenceDot);
  assert.equal(native.parentNode, enlarge.parentNode);
  stage.fire('click', { target: enlarge });
  assert.ok(camera.hasAttribute('data-habitat-focused'));
  stage.fire('click', { target: native });
  assert.ok(camera.hasAttribute('data-habitat-focused'), 'the camera control keeps its action');
  stage.fire('click', { target: enlarge });
  assert.ok(!camera.hasAttribute('data-habitat-focused'));
  enlarge.focus();
  for (const [key, state] of [['Enter', 'true'], [' ', 'false'], [' ', 'true'], ['Escape', 'false']]) {
    const listener = key === 'Escape' ? window : stage;
    assert.ok(listener.fire('keydown', { target: enlarge, key }).defaultPrevented);
    assert.equal(enlarge.getAttribute('aria-pressed'), state);
    assert.equal(camera.hasAttribute('data-habitat-focused'), state === 'true');
    assert.equal(doc.activeElement, enlarge);
  }
  assert.ok(!stage.fire('keydown', { target: native, key: ' ' }).defaultPrevented);
  doc.fire('focusin', { target: enlarge });
  camera.remove();
  doc.activeElement = doc.body;
  settle();
  const rowEnlarge = users.children[0].querySelector('[data-habitat-enlarge]');
  assert.equal(doc.activeElement, rowEnlarge, 'the same person retains focus when their camera closes');
  doc.fire('focusin', { target: rowEnlarge });
  doc.activeElement = doc.body;
  cameras.appendChild(camera);
  settle();
  assert.equal(doc.activeElement, camera.querySelector('[data-habitat-enlarge]'), 'reopening the camera carries focus to its button');
  layout._disengage();
  assert.equal(camera.getAttribute('role'), 'group');
  assert.equal(camera.getAttribute('tabindex'), '-1');
  assert.equal(camera.getAttribute('aria-label'), 'Original camera');
  assert.equal(camera.style.getPropertyValue('width'), '11rem');
  assert.equal(camera.getAttribute('aria-pressed'), null);
  assert.equal(camera.querySelector('[data-habitat-enlarge]'), null);
  assert.equal(screen.getAttribute('role'), null);
  assert.equal(screen.getAttribute('tabindex'), null);
  assert.equal(stage.listenerCount(), 0);
  layout.stop();
});

test('a phone keeps its real call controls and taps enlarge the tile', () => {
  const { stage, users, layout } = buildCall({ desktop: false });
  assert.equal(stage.querySelector('[data-habitat-stage-controls]'), null);
  const row = users.children[0];
  stage.fire('click', { target: row });
  assert.ok(row.hasAttribute('data-habitat-focused'));
  stage.fire('click', { target: row.querySelector('.user-item-name') });
  assert.ok(row.hasAttribute('data-habitat-focused'), 'the name keeps its profile action');
  stage.fire('click', { target: row.querySelector('button[data-habitat-enlarge]') });
  assert.ok(!row.hasAttribute('data-habitat-focused'));
  layout.stop();
});

test('on a phone the call buttons sit under the stage, and go back to the drawer with it', () => {
  const { doc, area, stage, context, voiceControls, layout, before } = buildCall({ desktop: false });
  const settings = doc.querySelector('[data-haven-region="voice-settings"]');
  assert.equal(voiceControls.parentNode, area);
  assert.equal(stage.nextSibling, settings, 'the settings panel opens right above the buttons');
  assert.equal(settings.nextSibling, voiceControls);
  assert.ok(voiceControls.hasAttribute('data-habitat-call-bar'));
  assert.equal(voiceControls.style.getPropertyValue('position'), 'static');
  assert.equal(voiceControls.style.getPropertyPriority('position'), 'important', 'Haven positions the bar inline');
  doc.querySelector('[data-habitat-call-view]').fire('click');
  assert.equal(voiceControls.parentNode, context);
  assert.equal(settings.parentNode, context);
  assert.equal(voiceControls.style.getPropertyValue('position'), 'absolute');
  assert.equal(voiceControls.style.getPropertyValue('top'), '');
  layout.stop();
  assert.equal(snapshot(doc.body), before);
});

test('the phone call dock, return pill and native audio actions follow the active room and rotation', async () => {
  const { doc, phoneMedia, voiceBar, voiceControls } = buildApp({ desktop: false, phone: true });
  const reply = el(doc, 'div', { id: 'reply-bar' });
  const area = region(doc, 'message-area', [reply]);
  doc.body.appendChild(area);
  doc.body.appendChild(el(doc, 'div', { id: 'voice-active-indicator' }));
  const roster = doc.querySelector('[data-haven-region="voice-roster"]');
  const audio = ['voice-mute-btn-header', 'voice-deafen-btn-header'].map(id => el(doc, 'button', { id }));
  for (const control of audio) roster.appendChild(control);
  const camera = el(doc, 'button', { id: 'voice-cam-btn' });
  const share = el(doc, 'button', { id: 'screen-share-btn' });
  const leave = doc.getElementById('voice-leave-sidebar-btn');
  voiceControls.insertBefore(camera, leave);
  voiceControls.insertBefore(share, leave);
  const original = snapshot(doc.body);
  const visits = [];
  Object.assign(window.app, {
    currentChannel: 'other', voice: { currentChannel: 'room', inVoice: true, isMuted: false },
    _getVoiceChannelLabel: () => '# Call room',
    switchChannel(code) { this.currentChannel = code; visits.push(code); },
    _isVoiceOnlyChannel: () => false
  });
  const layout = new HabitatLayout();
  layout.start();
  const pill = doc.querySelector('[data-habitat-phone-call]');
  Object.defineProperty(pill, 'isConnected', { get() { return doc.body.contains(pill); } });
  assert.equal(pill.nextSibling, reply);
  assert.equal(pill.hidden, false);
  const [room, mute] = pill.children;
  assert.equal(room.getAttribute('aria-label'), 'Return to call in Call room');
  doc.getElementById('voice-mute-btn').addEventListener('click', () => {
    window.app.voice.isMuted = true;
    FakeMutationObserver.notify(voiceBar);
  });
  mute.click();
  assert.equal(mute.getAttribute('aria-label'), 'Unmute');
  assert.equal(mute.getAttribute('aria-pressed'), 'true');
  room.click();
  await new Promise(setImmediate);
  assert.deepEqual(visits, ['room']);
  assert.equal(pill.hidden, true);
  const more = doc.querySelector('[data-habitat-call-more]');
  assert.deepEqual(voiceControls.children, [camera, share, ...audio, more, leave]);
  phoneMedia.set(false);
  assert.deepEqual(voiceControls.children, [camera, share, ...audio, more, leave]);
  phoneMedia.set(true);
  assert.deepEqual(voiceControls.children, [camera, share, ...audio, more, leave]);
  doc.querySelector('[data-habitat-call-view]').click();
  assert.equal(pill.hidden, false);
  assert.deepEqual(roster.children.filter(node => audio.includes(node)), audio);
  window.app.voice.inVoice = false;
  FakeMutationObserver.notify(voiceBar);
  assert.equal(pill.hidden, true);
  layout.stop();
  assert.equal(snapshot(doc.body), original);
});

test('a voice room already joined when the phone layout is built gets its call buttons too', () => {
  const { doc, voiceControls } = buildApp({ desktop: false, phone: true });
  const area = region(doc, 'message-area');
  doc.body.appendChild(area);
  doc.body.appendChild(el(doc, 'div', { id: 'voice-active-indicator' }));
  Object.assign(window.app, {
    currentChannel: 'lobi', voice: { inVoice: true, currentChannel: 'lobi' }, _isVoiceOnlyChannel: () => true
  });
  const layout = new HabitatLayout();
  layout.start();
  assert.equal(doc.querySelector('[data-habitat-call-stage]')?.parentNode, area, 'the room opens its stage as the layout comes up');
  assert.equal(voiceControls.parentNode, area, 'with the buttons under it, not left in the drawer');
  layout.stop();
});

test('on a desktop the call buttons stay docked in the sidebar footer', () => {
  const { area, footer, voiceControls, layout } = buildCall();
  assert.equal(voiceControls.parentNode, footer);
  assert.ok(!voiceControls.hasAttribute('data-habitat-call-bar'));
  assert.ok(!area.contains(voiceControls));
  layout.stop();
});

test('a click on someone under a voice room opens their profile, and only a card opened from the call carries their volume', () => {
  const { doc } = buildApp();
  window.t = key => key;
  const asked = [];
  const volumes = new Map();
  const applied = [];
  Object.assign(window.app, {
    user: { id: 1 },
    socket: { emit: (name, data) => asked.push([name, data]) },
    voiceChannelUsers: { lobi: [{ id: 1 }, { id: 2 }] },
    voice: { setVolume: (id, value) => applied.push([id, value]) },
    _getVoiceVolume: (id) => volumes.get(id) ?? 100,
    _setVoiceVolume: (id, value) => volumes.set(id, value),
    _positionProfilePopup: () => { window.app.placed = true; }
  });
  const list = doc.getElementById('channel-list');
  const person = (id, bot = 'false') => el(doc, 'div', { class: 'channel-voice-user', 'data-user-id': String(id), 'data-is-bot': bot });
  const other = person(2);
  const robot = person(7, 'true');
  const live = el(doc, 'button', { class: 'cvu-live' });
  other.appendChild(live);
  list.appendChild(other);
  list.appendChild(robot);
  const layout = new HabitatLayout();
  layout.start();

  list.fire('click', { target: live });
  list.fire('click', { target: robot });
  assert.deepEqual(asked, [], 'the live button and a bot keep their own behaviour');
  list.fire('click', { target: other });
  assert.deepEqual(asked, [['get-user-profile', { userId: 2 }]]);
  assert.equal(window.app._profilePopupAnchor, other, 'the card opens beside the name');

  // Haven answers by putting the card on the page.
  const card = (id) => el(doc, 'div', { id: 'profile-popup', 'data-habitat-avatar-id': String(id) }, [
    el(doc, 'div', { class: 'profile-popup-body' }, [el(doc, 'div', { class: 'profile-popup-actions' })])
  ]);
  const theirs = card(2);
  doc.body.appendChild(theirs);
  FakeMutationObserver.notify(doc.body);
  const tools = theirs.querySelector('[data-habitat-voice-tools]');
  assert.ok(tools, 'a card opened from the voice room gets the volume row');
  assert.equal(theirs.getAttribute('data-habitat-voice-card'), 'true');
  assert.equal(tools.nextSibling, theirs.querySelector('.profile-popup-actions'), 'above the card\'s own buttons');
  assert.ok(window.app.placed, 'the taller card is placed again');
  assert.equal(theirs.querySelector('[data-habitat-profile-action="volume"]'), null, 'no separate volume button');
  const slider = tools.querySelector('input');
  const mute = tools.querySelector('button');
  assert.equal(slider.value, '100');
  slider.value = '60';
  slider.fire('input');
  assert.equal(volumes.get(2), 60);
  assert.deepEqual(applied.at(-1), [2, 0.6]);
  mute.fire('click');
  assert.equal(volumes.get(2), 0);
  assert.equal(mute.getAttribute('aria-pressed'), 'true');
  mute.fire('click');
  assert.equal(volumes.get(2), 100);
  FakeMutationObserver.notify(doc.body);
  assert.equal(theirs.querySelectorAll('[data-habitat-voice-tools]').length, 1, 'drawn once');

  window.app.voiceChannelUsers = {};
  FakeMutationObserver.notify(list);
  assert.equal(theirs.querySelector('[data-habitat-voice-tools]'), null);
  window.app.voiceChannelUsers = { lobi: [{ id: 2 }] };
  // Haven redraws the row the card came from; the card keeps its origin.
  window.app._profilePopupAnchor = null;
  FakeMutationObserver.notify(list);
  assert.ok(theirs.querySelector('[data-habitat-voice-tools]'));
  theirs.remove();

  // The same person in a call, opened from a message or the member list: no volume.
  for (const opener of [el(doc, 'span', { class: 'message-author' }), el(doc, 'div', { class: 'user-item' }), null]) {
    window.app._profilePopupAnchor = opener;
    const elsewhere = card(2);
    doc.body.appendChild(elsewhere);
    FakeMutationObserver.notify(doc.body);
    assert.equal(elsewhere.querySelector('[data-habitat-voice-tools]'), null);
    assert.equal(elsewhere.getAttribute('data-habitat-voice-card'), 'false');
    elsewhere.remove();
  }
  // Haven's voice roster, which the call stage and the DM call band hold, and a camera tile.
  for (const opener of [el(doc, 'span', { class: 'user-item-name' }), el(doc, 'div', { class: 'webcam-tile' })]) {
    const row = el(doc, 'div', { class: 'voice-user-item', 'data-user-id': '2' }, [opener]);
    window.app._profilePopupAnchor = opener.matches('.webcam-tile') ? opener : row.children[0];
    const staged = card(2);
    doc.body.appendChild(staged);
    FakeMutationObserver.notify(doc.body);
    assert.ok(staged.querySelector('[data-habitat-voice-tools]'));
    staged.remove();
  }
  window.app._profilePopupAnchor = other;

  // Your own card, and the card of someone who is not in a voice room, stay as they are.
  theirs.remove();
  for (const id of [1, 5]) {
    const plain = card(id);
    doc.body.appendChild(plain);
    FakeMutationObserver.notify(doc.body);
    assert.equal(plain.querySelector('[data-habitat-voice-tools]'), null);
    if (id === 1) assert.equal(plain.querySelector('[data-habitat-profile-action="note"]'), null);
    plain.remove();
  }
  // A member's own theme keeps the same quiet actions and note.
  const custom = card(5);
  custom.setAttribute('class', 'profile-popup has-profile-theme');
  doc.body.appendChild(custom);
  FakeMutationObserver.notify(doc.body);
  assert.ok(custom.querySelector('[data-habitat-profile-action="note"]'));
  custom.remove();
  doc.body.appendChild(theirs);
  layout.stop();
  assert.equal(theirs.querySelector('[data-habitat-profile-action]'), null);
  assert.equal(theirs.querySelector('[data-habitat-voice-tools]'), null);
  assert.equal(theirs.hasAttribute('data-habitat-voice-card'), false);
  assert.equal(list.listenerCount(), 0);
});

test('Voice Connected opens details and the separate Room / Server link follows the live call', () => {
  const app = buildApp();
  const { doc, voiceBar } = app;
  const brand = el(doc, 'span', { id: 'sidebar-brand-name', 'data-original-text': 'Home' });
  doc.body.appendChild(brand);
  const visits = [];
  window.app.voice = { inVoice: true, currentChannel: 'lobi' };
  window.app.switchChannel = code => visits.push(code);
  window.app._isVoiceOnlyChannel = (code) => code === 'lobi';
  const layout = new HabitatLayout();
  layout.start();
  const panel = doc.querySelector('[data-habitat-connection]');
  assert.ok(panel.hidden);
  const status = el(doc, 'span', { class: 'voice-bar-status-text' });
  const name = el(doc, 'span', { class: 'voice-bar-channel', title: 'Native' });
  const copy = el(doc, 'div', { class: 'voice-bar-status' }, [status, name]);
  const native = snapshot(copy);
  name.textContent = '# Lobi';
  voiceBar.appendChild(copy);
  app.call(true);
  assert.equal(status.getAttribute('role'), 'button');
  assert.equal(status.getAttribute('tabindex'), '0');
  assert.equal(name.getAttribute('data-habitat-voice-title'), 'Lobi / Home');
  assert.equal(name.getAttribute('role'), 'link');
  assert.equal(name.getAttribute('tabindex'), '0');
  assert.equal(name.getAttribute('aria-label'), 'Lobi / Home');
  assert.equal(name.getAttribute('data-habitat-room-link'), 'voice');
  assert.equal(copy.getAttribute('role'), null, 'the link and button have separate keyboard targets');
  voiceBar.getBoundingClientRect = () => ({ left: 80, top: 700, width: 260 });
  window.innerHeight = 900;
  voiceBar.fire('click', { target: status });
  assert.ok(!panel.hidden);
  assert.equal(status.getAttribute('aria-expanded'), 'true');
  assert.equal(panel.style.getPropertyValue('bottom'), '208px', 'just above the bar');
  assert.equal(panel.style.maxHeight, 'calc(700px - 1rem)');
  doc.fire('keydown', { key: 'Escape', target: doc.body });
  assert.ok(panel.hidden);
  voiceBar.fire('keydown', { key: ' ', target: status });
  assert.ok(!panel.hidden);
  assert.ok(voiceBar.fire('click', { target: name }).stopped);
  assert.ok(panel.hidden);
  brand.setAttribute('data-original-text', 'Renamed');
  FakeMutationObserver.notify(brand);
  assert.equal(name.getAttribute('aria-label'), 'Lobi / Renamed');
  name.textContent = '# Hangout';
  window.app.voice.currentChannel = 'chat';
  app.call(true);
  assert.equal(name.getAttribute('data-habitat-room-link'), 'channel');
  assert.equal(name.getAttribute('aria-label'), '# Hangout / Renamed');
  assert.ok(voiceBar.fire('keydown', { target: name, key: 'Enter' }).defaultPrevented);
  assert.deepEqual(visits, ['lobi', 'chat']);
  assert.ok(panel.hidden);
  app.call(false);
  assert.ok(panel.hidden, 'the details close with the call');
  assert.ok(!voiceBar.hasAttribute('data-habitat-signal'));
  // The layout leaving in the middle of a call hands the bar back as Haven drew it.
  assert.equal(snapshot(copy), native, 'the replaced native controls also recover their attributes');
  voiceBar.appendChild(copy);
  app.call(true);
  assert.equal(status.getAttribute('role'), 'button');
  layout.stop();
  assert.equal(snapshot(copy), native);
  assert.equal(doc.querySelector('[data-habitat-connection]'), null);
  assert.equal(FakeMutationObserver.live.size, 0);
});

test('the channel disclosure preserves its original buttons and their visibility', () => {
  const { doc } = buildApp();
  const copy = el(doc, 'button', { id: 'copy-code-btn' });
  const settings = el(doc, 'button', { id: 'channel-code-settings-btn' });
  settings.style.display = 'none';
  const box = el(doc, 'div', { id: 'header-actions-box' }, [copy, settings]);
  doc.body.appendChild(box);
  const before = snapshot(box);
  const layout = new HabitatLayout();
  layout.start();
  const menu = doc.querySelector('[data-habitat-channel-menu]');
  assert.equal(copy.parentNode, menu.querySelector('[data-habitat-channel-management]'));
  assert.equal(settings.style.display, 'none');
  layout.stop();
  assert.equal(snapshot(box), before);
});

test('phone menu marks cover native decorations and restore the same rows and reaction choices', () => {
  const { doc } = buildApp({ desktop: false, phone: true });
  const raw = el(doc, 'span', { class: 'ctx-icon' });
  raw.textContent = '✏️';
  const swapped = el(doc, 'i', { class: 'haven-glyph', 'data-haven-glyph': '🗑️' });
  const fn = el(doc, 'span', { class: 'cfn-label' }, [el(doc, 'i', { class: 'haven-glyph', 'data-haven-glyph': '🔒' })]);
  const reaction = el(doc, 'button', { 'data-habitat-quick-emoji': '' }, [el(doc, 'i', { class: 'haven-glyph', 'data-haven-glyph': '😀' })]);
  const menu = el(doc, 'div', { class: 'channel-ctx-menu' }, [
    el(doc, 'button', {}, [raw]), el(doc, 'button', {}, [swapped]), el(doc, 'div', { class: 'cfn-row' }, [fn]), reaction
  ]);
  const before = snapshot(menu);
  const restore = new HabitatLayout()._phoneMenuMarks(menu);
  assert.deepEqual(menu.children.map(row => row.getAttribute('data-habitat-mark')), ['edit', 'trash', 'lock', null]);
  restore();
  assert.equal(snapshot(menu), before);
  const html = fs.readFileSync(path.join(ROOT, 'public/app.html'), 'utf8');
  const theme = fs.readFileSync(path.join(ROOT, 'themes/habitat-grafit.theme.css'), 'utf8');
  for (const [, symbol] of html.matchAll(/class="cfn-label">([^< ]+) /g)) {
    assert.ok(HabitatLayout.PHONE_MENU_MARKS[symbol.replace(/\uFE0F/g, '')], symbol);
  }
  for (const mark of Object.values(HabitatLayout.PHONE_MENU_MARKS)) assert.ok(theme.includes('--hb-icon-' + mark + ': url('), mark);
});

test('touch sheets escape their stacking context without moving menus and return through the native Escape handler', t => {
  const { doc, account } = buildApp({ desktop: false, phone: true });
  const events = new FakeTarget();
  window.addEventListener = events.addEventListener.bind(events);
  window.removeEventListener = events.removeEventListener.bind(events);
  globalThis.getComputedStyle = () => ({ getPropertyValue: () => '1' });
  t.mock.method(doc, 'createElement', function (tag) {
    const node = new FakeElement(tag, doc);
    node.showPopover = () => { node.inTopLayer = true; };
    node.hidePopover = () => { node.inTopLayer = false; };
    Object.defineProperty(node, 'isConnected', { get() { return doc.body.contains(node); } });
    return node;
  });
  const menu = el(doc, 'div', { 'data-habitat-menu': 'account' });
  const first = el(doc, 'button', { tabindex: '0' });
  const last = el(doc, 'button', { tabindex: '0' });
  menu.appendChild(first);
  menu.appendChild(last);
  menu.hidden = true;
  account.appendChild(menu);
  const area = region(doc, 'message-area');
  const pins = el(doc, 'div', { id: 'pinned-panel' });
  const summary = el(doc, 'summary', { tabindex: '0' });
  const closePins = el(doc, 'button', { tabindex: '0' });
  pins.appendChild(summary);
  pins.appendChild(closePins);
  pins.style.display = 'none';
  area.appendChild(pins);
  const picker = el(doc, 'div', { id: 'emoji-picker' });
  const addMenu = el(doc, 'div', { class: 'input-actions-box' });
  const composer = region(doc, 'composer', [picker, addMenu]);
  area.appendChild(composer);
  doc.body.appendChild(area);
  picker.style.display = 'none';
  const plugin = new HabitatLayout();
  const stop = plugin._installPhoneSheets();
  t.after(stop);
  const scrim = doc.querySelector('[data-habitat-sheet-scrim]');
  doc.flushFrames();
  assert.equal(scrim.hidden, true);
  pins.style.display = 'block';
  FakeMutationObserver.notify(pins);
  doc.flushFrames();
  assert.ok(pins.inTopLayer && scrim.inTopLayer && doc.activeElement === summary);
  closePins.focus();
  assert.ok(doc.fire('keydown', { key: 'Tab' }).defaultPrevented);
  assert.equal(doc.activeElement, summary);
  pins.style.display = 'none';
  FakeMutationObserver.notify(pins);
  doc.flushFrames();
  assert.ok(scrim.hidden && !pins.hasAttribute('popover') && pins.parentNode === area);
  addMenu.setAttribute('class', 'input-actions-box open');
  FakeMutationObserver.notify(addMenu);
  doc.flushFrames();
  assert.ok(addMenu.inTopLayer && scrim.inTopLayer);
  addMenu.setAttribute('class', 'input-actions-box');
  FakeMutationObserver.notify(addMenu);
  doc.flushFrames();
  assert.ok(scrim.hidden && !addMenu.inTopLayer);
  menu.hidden = false;
  FakeMutationObserver.notify(menu);
  doc.flushFrames();
  assert.ok(menu.inTopLayer && scrim.inTopLayer);
  assert.ok(menu.parentNode === account && plugin._phoneSheet === menu && doc.activeElement === first);
  last.focus();
  assert.ok(doc.fire('keydown', { key: 'Tab' }).defaultPrevented);
  assert.ok(doc.activeElement === first);
  menu.dispatchEvent = event => {
    assert.equal(event.key, 'Escape');
    menu.hidden = true;
    FakeMutationObserver.notify(menu);
  };
  const keyboard = globalThis.KeyboardEvent;
  globalThis.KeyboardEvent = class { constructor(type, init) { Object.assign(this, { type }, init); } };
  t.after(() => { if (keyboard) globalThis.KeyboardEvent = keyboard; else delete globalThis.KeyboardEvent; });
  assert.ok(events.fire('pointerdown', { target: scrim }).immediate);
  assert.equal(menu.hidden, false, 'the finger must lift on the scrim');
  assert.ok(events.fire('click', { target: scrim }).immediate);
  doc.flushFrames();
  assert.ok(scrim.hidden && !menu.inTopLayer && !menu.hasAttribute('popover') && !menu.hasAttribute('data-habitat-sheet'));
  const row = el(doc, 'li', { class: 'message-compact', 'data-msg-id': '19' });
  const messageMenu = el(doc, 'div', { id: 'message-context-menu', class: 'channel-ctx-menu' });
  messageMenu._anchorEl = row;
  doc.body.appendChild(messageMenu);
  FakeMutationObserver.notify(doc.body, [{ addedNodes: [messageMenu] }]);
  doc.flushFrames();
  assert.ok(row.hasAttribute('data-habitat-pressed'));
  messageMenu.remove();
  FakeMutationObserver.notify(doc.body);
  doc.flushFrames();
  assert.ok(!row.hasAttribute('data-habitat-pressed'));
  picker.style.display = 'flex';
  FakeMutationObserver.notify(picker);
  doc.flushFrames();
  assert.ok(picker.inTopLayer && area.hasAttribute('data-habitat-picker-open'));
  const child = el(doc, 'div', { class: 'emoji-skin-menu' });
  doc.body.appendChild(child);
  FakeMutationObserver.notify(doc.body, [{ addedNodes: [child] }]);
  doc.flushFrames();
  assert.ok(plugin._phoneSheet === child);
  child.remove();
  FakeMutationObserver.notify(doc.body);
  doc.flushFrames();
  assert.ok(plugin._phoneSheet === picker);
  stop();
  assert.ok(!area.hasAttribute('data-habitat-picker-open') && !picker.hasAttribute('popover'));
  assert.equal(events.listenerCount(), 0);
  assert.equal(FakeMutationObserver.live.size, 0);
});

test('a touch hold opens one native message menu, cancels for movement and scroll and shields its click', t => {
  const { doc } = buildApp({ desktop: false, phone: true });
  const list = region(doc, 'message-list');
  const row = el(doc, 'li', { class: 'message-compact', 'data-msg-id': '19' });
  const dots = el(doc, 'button', { class: 'msg-dots-btn' });
  const link = el(doc, 'a');
  row.appendChild(dots);
  row.appendChild(link);
  row.isConnected = true;
  list.appendChild(row);
  doc.body.appendChild(list);
  const events = new FakeTarget();
  window.addEventListener = events.addEventListener.bind(events);
  const oldMouse = globalThis.MouseEvent;
  globalThis.MouseEvent = class { constructor(type, init) { Object.assign(this, { type }, init); } };
  t.after(() => { if (oldMouse) globalThis.MouseEvent = oldMouse; else delete globalThis.MouseEvent; });
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  let opens = 0;
  row.dispatchEvent = event => {
    assert.equal(event.type, 'contextmenu');
    assert.ok(event.bubbles && event.cancelable);
    if (!events.fire(event.type, { target: row }).immediate) opens++;
  };
  const plugin = new HabitatLayout();
  const stop = plugin._watchPhonePress((node, type, fn, opts) => node.addEventListener(type, fn, opts), () => {});
  const touch = (type, target = row, x = 20) => list.fire(type, { target, touches: [{ clientX: x, clientY: 21 }] });
  touch('touchstart');
  t.mock.timers.tick(449);
  assert.equal(opens, 0);
  t.mock.timers.tick(1);
  assert.equal(opens, 1);
  assert.ok(events.fire('contextmenu', { target: row }).immediate);
  touch('touchend');
  assert.ok(events.fire('click', { target: row, detail: 1 }).defaultPrevented);
  for (const cancel of ['touchend', 'scroll', 'touchcancel', 'touchmove']) {
    touch('touchstart');
    touch(cancel, row, 42);
    t.mock.timers.tick(500);
  }
  touch('touchstart', link);
  t.mock.timers.tick(500);
  assert.equal(opens, 1);
  touch('touchstart');
  assert.ok(!events.fire('contextmenu', { target: row }).immediate, 'Android gets the first native menu');
  t.mock.timers.tick(500);
  assert.equal(opens, 1);
  touch('touchend');
  touch('touchstart');
  stop();
  t.mock.timers.tick(500);
  assert.equal(opens, 1);
  assert.ok(list.fire('click', { target: dots, detail: 0 }).defaultPrevented);
  assert.equal(opens, 2, 'keyboard and screen-reader activation open the same menu');
  const grid = el(doc, 'div', { class: 'media-grid' });
  const image = el(doc, 'img', { class: 'chat-image' });
  grid.appendChild(image);
  row.appendChild(grid);
  touch('touchstart', image);
  t.mock.timers.tick(500);
  assert.equal(opens, 2, 'Android thumbnails keep the native image menu');
  doc.body.setAttribute('class', 'is-ios');
  touch('touchstart', image);
  t.mock.timers.tick(500);
  assert.equal(opens, 3, 'iOS thumbnails also work inside a media grid');
  grid.scrollWidth = 100;
  grid.clientWidth = 50;
  globalThis.getComputedStyle = () => ({ overflowX: 'auto' });
  touch('touchstart', image);
  t.mock.timers.tick(500);
  assert.equal(opens, 3, 'an actual horizontal scroller keeps the gesture');
});

test('holding a drawer row opens its native menu once and leaves a tap or scroll alone', t => {
  const { doc } = buildApp({ desktop: false, phone: true });
  const nav = doc.querySelector('[data-haven-region="navigation-sidebar"]');
  const plugin = new HabitatLayout();
  const native = [];
  const mouse = globalThis.MouseEvent;
  globalThis.MouseEvent = class { constructor(type, init) { Object.assign(this, { type }, init); } };
  t.after(() => { if (mouse) globalThis.MouseEvent = mouse; else delete globalThis.MouseEvent; });
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const stop = plugin._watchDrawerActions(nav, (node, type, fn, opts) => node.addEventListener(type, fn, opts));
  const touch = (type, target, x = 30) => nav.fire(type, { target, touches: [{ clientX: x, clientY: 50 }] });
  for (const attrs of [{ class: 'channel-item', 'data-code': 'room' }, { class: 'channel-item dm-item', 'data-code': 'dm' },
    { class: 'category-label', 'data-short-name-menu': '1' }]) {
    const row = el(doc, 'div', attrs);
    const label = el(doc, 'button', { class: 'channel-name' });
    const plus = el(doc, 'button', { 'data-habitat-row-action': 'plus' });
    row.appendChild(label);
    row.appendChild(plus);
    row.isConnected = true;
    nav.appendChild(row);
    row.dispatchEvent = event => {
      assert.equal(event.type, 'contextmenu');
      assert.equal(event.clientX, 30);
      assert.ok(!window.fire('contextmenu', { target: row }).immediate);
      native.push(row);
    };
    touch('touchstart', attrs['data-code'] ? label : row);
    t.mock.timers.tick(450);
    assert.equal(native.pop(), row);
    assert.ok(window.fire('contextmenu', { target: row }).immediate, 'Android cannot open the menu a second time');
    touch('touchend', row);
    assert.ok(window.fire('click', { target: label, detail: 1 }).defaultPrevented, 'the held room stays unread');
    for (const type of ['touchend', 'touchmove', 'scroll', 'touchcancel']) {
      touch('touchstart', row);
      touch(type, row, 50);
      t.mock.timers.tick(500);
      assert.equal(window.fire('click', { target: label, detail: 1 }).defaultPrevented, undefined);
    }
    touch('touchstart', plus);
    t.mock.timers.tick(500);
    assert.equal(native.length, 0, 'dedicated controls keep their own tap');
    touch('touchstart', row);
    nav.setAttribute('inert', '');
    t.mock.timers.tick(500);
    assert.equal(native.length, 0, 'closing the drawer during a hold cannot open an off-screen menu');
    nav.removeAttribute('inert');
  }
  touch('touchstart', nav.querySelector('.channel-item[data-code]'));
  stop();
  t.mock.timers.tick(500);
  assert.equal(native.length, 0);
});

test('phone list headings expose only their available native tools and restore focus to Add', () => {
  const { doc } = buildApp({ desktop: false, phone: true });
  const nav = doc.querySelector('[data-haven-region="navigation-sidebar"]');
  const headings = [
    ['channels-toggle', 'data-habitat-add-button', ['sub-channel-panel-btn', 'arrange-channels-btn', 'organize-channels-btn']],
    ['dm-toggle-header', 'data-habitat-new-dm', ['dm-sort-btn', 'organize-dms-btn']]
  ];
  let opener, chosen;
  window.app._focusContextMenu = (menu, anchor) => { opener = anchor; menu.firstElementChild.focus(); };
  window.app._fitCtxMenu = () => {};
  const stop = new HabitatLayout()._watchDrawerActions(nav, (node, type, fn, opts) => node.addEventListener(type, fn, opts));
  for (const [id, add, ids] of headings) {
    const plus = el(doc, 'button', { [add]: '' });
    const heading = el(doc, 'h5', { id }, [el(doc, 'span', { class: 'section-label-text' }), plus]);
    nav.appendChild(heading);
    const controls = ids.map(key => {
      const control = el(doc, 'button', { id: key, 'data-i18n-title': 'label-' + key });
      heading.appendChild(control);
      control.isConnected = true;
      control.addEventListener('click', () => { chosen = key; });
      return control;
    });
    controls.at(-1).style.display = 'none';
    assert.ok(nav.fire('contextmenu', { target: heading }).defaultPrevented);
    const menu = doc.body.querySelector('.channel-ctx-menu');
    assert.equal(menu.children.length, controls.length - 1, 'hidden native actions stay hidden');
    assert.equal(opener, plus);
    assert.ok(menu.firstElementChild.querySelector('[data-habitat-mark]'));
    assert.equal(menu.firstElementChild.children[1].textContent, 'label-' + ids[0]);
    assert.ok(menu.firstElementChild.fire('click').stopped, 'the same tap cannot close a newly opened sort menu');
    assert.equal(chosen, ids[0]);
    assert.equal(doc.activeElement, plus, 'the drawer keeps focus if the native action leaves it open');
    assert.equal(menu.parentNode, null);
    nav.fire('contextmenu', { target: heading });
    doc.body.querySelector('.channel-ctx-menu').fire('close');
    assert.equal(doc.body.querySelector('.channel-ctx-menu'), null);
  }
  nav.fire('contextmenu', { target: nav.querySelector('#dm-toggle-header') });
  stop();
  assert.equal(doc.body.querySelector('.channel-ctx-menu'), null);
});

test('message menus put four frequent reactions and the permitted everyday actions first at all widths', () => {
  const { doc, media, phoneMedia } = buildApp();
  const row = el(doc, 'li', { class: 'message', 'data-msg-id': '73', 'data-raw-content': 'Line one\nLine two' }, [
    el(doc, 'button', { class: 'reaction-badge own', 'data-emoji': '👍🏽' })
  ]);
  const order = ['copy-href', 'reply', 'quote', 'react', 'edit', 'copy-link', 'pin', 'thread', 'delete'];
  const menu = el(doc, 'div', { id: 'message-context-menu' }, order.map(action => {
    const label = el(doc, 'span');
    label.textContent = action;
    const button = el(doc, 'button', { 'data-action': action }, [label]);
    Object.defineProperty(button, 'lastElementChild', { get: () => button.children.at(-1) });
    return button;
  }));
  const roleButton = el(doc, 'button', { 'data-msg-id': '73' });
  row.appendChild(roleButton);
  menu._anchorEl = roleButton;
  row.isConnected = true;
  const emitted = [], counted = [], copied = [], picked = [];
  let allowed = true;
  Object.assign(window.app, {
    currentChannel: 'home', _channelAllowsReactions: code => allowed && code === 'home',
    emojis: ['🌲', '🔥', '👌', '💡'], _getQuickEmojis: () => Array(8).fill(':missing:'),
    _unicodeEmojiNames: { '👍': 'thumbs up', '🌲': 'evergreen tree', '🔥': 'fire' },
    emojiNames: { '👍': 'thumbs up like good yes', '🌲': 'evergreen tree' },
    _toneEmoji: emoji => emoji === '👍' ? '👍🏽' : emoji,
    _reactionUsage(emoji) { if (emoji) counted.push(emoji); return [':gone:', ':tree:', '👍', '👍🏽', '🌲']; },
    _findNamedEmoji: name => name === 'tree' ? { url: '/uploads/emoji/tree.png' } : null,
    _copyTextFallback: value => copied.push(value), _hideMessageContextMenu() {}, _closeReactionPickers() {},
    _showReactionPicker(target, id) {
      assert.equal(target, row);
      assert.equal(id, 73);
      const more = el(doc, 'button', { class: 'reaction-more-btn' });
      more.addEventListener('click', () => picked.push(id));
      row.appendChild(more);
    },
    _focusContextMenu() {}, _fitCtxMenu() {},
    socket: { emit: (...args) => emitted.push(args) }
  });
  window.HavenE2E = { isEncrypted: value => value === 'encrypted envelope' };
  const plugin = new HabitatLayout();
  plugin.start();
  doc.body.appendChild(menu);
  const open = () => doc.fire('habitat:context-menu', { target: menu });
  const action = name => menu.querySelector(`[data-action="${name}"]`);
  const buttons = () => menu.querySelectorAll('[data-habitat-quick-emoji]');
  for (const width of [1440, 800, 375]) {
    window.innerWidth = width;
    media.set(width > 900);
    phoneMedia.set(width <= 768);
    open();
    const names = ['tree', 'thumbs up', 'evergreen tree', 'fire'];
    assert.deepEqual(buttons().map(b => b.getAttribute('aria-label')), names, String(width));
    assert.deepEqual(buttons().map(b => b.title), names, String(width));
    const more = menu.querySelector('[data-habitat-quick-add]');
    assert.equal(more.getAttribute('aria-label'), 'Add Reaction');
    assert.equal(more.title, 'Add Reaction');
    assert.equal(buttons()[0].firstElementChild.getAttribute('src'), '/uploads/emoji/tree.png');
    assert.deepEqual(buttons().map(b => b.getAttribute('aria-checked')), ['false', 'true', 'false', 'false']);
    assert.ok(menu.firstElementChild.hasAttribute('data-user-content'), 'Glyphs must preserve the members’ reaction emoji');
    assert.deepEqual(menu.children.map(node => node.dataset.action || (node.hasAttribute('data-habitat-quick-react') ? 'quick' : node.hasAttribute('data-habitat-unread-from') ? 'unread' : 'copy')),
      ['quick', 'reply', 'edit', 'thread', 'copy', 'unread', 'copy-link', 'copy-href', 'quote', 'pin', 'delete']);
    assert.equal(action('react'), null);
    assert.equal(action('thread').lastElementChild.textContent, 'Create Thread');
    menu._restoreHabitatActions();
    assert.deepEqual(menu.children.map(node => node.dataset.action), order);
    assert.equal(action('react').lastElementChild.textContent, 'react');
    assert.equal(action('thread').lastElementChild.textContent, 'thread');
  }
  const usage = window.app._reactionUsage;
  window.app._reactionUsage = () => ['👍', '👎', '😂', '❤️'];
  open();
  assert.deepEqual(buttons().map(button => button.getAttribute('aria-label')),
    ['thumbs up', 'thumbs down', 'face with tears of joy', 'red heart']);
  menu._restoreHabitatActions();
  doc.documentElement.lang = 'tr';
  open();
  assert.deepEqual(buttons().map(b => [b.title, b.getAttribute('aria-label')]),
    ['başparmak yukarı', 'başparmak aşağı', 'sevinç gözyaşları döken yüz', 'kırmızı kalp'].map(name => [name, name]));
  menu._restoreHabitatActions();
  window.app._reactionUsage = () => ['🔥', '💯', '😮', '😢'];
  open();
  assert.deepEqual(buttons().map(b => b.getAttribute('aria-label')), ['ateş', 'yüz puan', 'ağzı açık yüz', 'ağlayan yüz']);
  const unread = menu.querySelector('[data-habitat-unread-from]');
  assert.equal(unread.children[1].textContent, 'Okunmadı olarak işaretle');
  const marked = [];
  window.app._markMessageUnread = item => marked.push(item);
  unread.click();
  window.app.currentChannel = 'elsewhere';
  unread.click();
  assert.deepEqual(marked, [row]);
  window.app.currentChannel = 'home';
  doc.documentElement.lang = 'en';
  menu._restoreHabitatActions();
  window.app._reactionUsage = usage;
  open();
  buttons()[0].click();
  buttons()[1].click();
  assert.deepEqual(emitted, [['add-reaction', { messageId: 73, emoji: ':tree:' }], ['remove-reaction', { messageId: 73, emoji: '👍🏽' }]]);
  assert.deepEqual(counted, [':tree:']);
  menu.querySelector('[data-habitat-quick-add]').click();
  assert.deepEqual(picked, [73]);
  menu.querySelector('[data-habitat-copy-text]').click();
  assert.deepEqual(copied, ['Line one\nLine two']);
  const body = el(doc, 'div', { class: 'message-content' });
  row.appendChild(body);
  const attachment = el(doc, 'div', { class: 'content-media-part' });
  const caption = el(doc, 'div', { class: 'content-text-part' });
  caption.innerText = 'A caption';
  body.appendChild(attachment);
  body.appendChild(caption);
  const copy = menu.querySelector('[data-habitat-copy-text]');
  copy.click();
  assert.equal(copied.at(-1), 'A caption');
  caption.remove();
  copy.click();
  attachment.remove();
  window.app.channels = [{ code: 'home', is_dm: true }];
  row.setAttribute('data-raw-content', 'encrypted envelope');
  copy.click();
  row.setAttribute('data-raw-content', 'platform.e2e.waiting_for_key');
  copy.click();
  row.setAttribute('data-raw-content', 'secret');
  row.setAttribute('data-burn-seconds', '10');
  copy.click();
  row.removeAttribute('data-burn-seconds');
  row.setAttribute('data-nsfw', '1');
  copy.click();
  row.removeAttribute('data-nsfw');
  row.setAttribute('class', 'message message-burned');
  copy.click();
  assert.equal(copied.length, 2, 'attachments, ciphertext, covered and expired content stay out of the clipboard');
  allowed = false;
  buttons()[0].click();
  assert.equal(emitted.length, 2, 'the channel can lock while the menu is open');
  menu._restoreHabitatActions();
  // DMs and posting locks arrive with these rows already omitted by the native menu builder.
  const nativeReply = action('reply'), nativeThread = action('thread'), nativeLink = action('copy-link');
  nativeThread.remove();
  nativeLink.remove();
  open();
  assert.ok(action('reply'));
  assert.equal(action('thread'), null);
  assert.equal(action('copy-link'), null);
  menu._restoreHabitatActions();
  nativeReply.remove();
  open();
  assert.equal(action('reply'), null);
  assert.equal(action('thread'), null);
  menu._restoreHabitatActions();
  menu.prepend(nativeReply);
  menu.insertBefore(nativeLink, action('pin'));
  menu.insertBefore(nativeThread, action('delete'));
  menu.insertBefore(action('copy-href'), nativeReply);
  row.appendChild(el(doc, 'button', { class: 'thread-preview' }));
  open();
  assert.equal(menu.querySelector('[data-habitat-quick-react]'), null);
  assert.equal(action('react'), null);
  assert.equal(menu.querySelector('[data-habitat-copy-text]'), null);
  assert.equal(action('thread').lastElementChild.textContent, 'thread');
  plugin.stop();
  assert.deepEqual(menu.children.map(node => node.dataset.action), order);
  assert.equal(menu._restoreHabitatActions, undefined);
});

test('the header keeps native controls in tab order across desktop, tablet and phone', () => {
  const { doc, media, phoneMedia, context } = buildApp();
  const workspace = doc.getElementById('app');
  workspace.setAttribute('id', 'app-body');
  context.setAttribute('id', 'right-sidebar');
  const controls = ids => ids.map(id => el(doc, 'button', { id }));
  const mobile = el(doc, 'button', { id: 'mobile-users-btn', 'aria-label': 'Members' });
  const [toggle, call, join] = controls(['sidebar-toggle-btn', 'voice-join-btn', 'voice-join-mobile']);
  const callLabel = el(doc, 'span', { id: 'voice-join-label' });
  callLabel.textContent = 'Join Voice';
  call.appendChild(callLabel);
  const [searchButton, pins, gallery, threads] = controls(['search-toggle-btn', 'pinned-toggle-btn', 'gallery-toggle-btn', 'threads-toggle-btn']);
  for (const attr of ['title', 'aria-label']) {
    searchButton.setAttribute(attr, 'Search messages (Ctrl+F)');
    searchButton.setAttribute('data-i18n-' + attr, 'header.search_messages');
  }
  const box = el(doc, 'div', { id: 'header-actions-box' }, [searchButton, pins, gallery, threads]);
  const input = el(doc, 'input', { id: 'search-input', placeholder: 'Search... from:user in:#channel has:image',
    'data-i18n-placeholder': 'header.search_placeholder' });
  const sort = el(doc, 'div', { id: 'sfp-sort' });
  const chips = el(doc, 'div', { class: 'sfp-chips' });
  const filter = el(doc, 'div', { id: 'search-filter-popover' }, [chips, sort]);
  const search = el(doc, 'div', { id: 'search-container' }, [input, filter]);
  const tokens = [];
  window.app._sfpAppend = token => tokens.push(token);
  let clears = 0;
  input.addEventListener('input', () => { if (!input.value) clears++; });
  search.style.display = 'none';
  searchButton.addEventListener('click', () => { search.style.display = 'flex'; input.focus(); });
  const channelName = el(doc, 'h3', { id: 'channel-header-name' });
  channelName.textContent = '#habitat';
  const info = el(doc, 'div', { class: 'channel-info' }, [channelName]);
  const voices = el(doc, 'div', { class: 'voice-controls' }, [mobile, call]);
  const update = el(doc, 'a', { id: 'update-banner' });
  const head = region(doc, 'channel-header', [info, box, search, update, voices]);
  const topic = el(doc, 'div', { id: 'channel-topic-bar' });
  const main = doc.querySelector('[data-haven-region="main"]');
  main.appendChild(head);
  main.appendChild(topic);
  workspace.appendChild(toggle);
  context.appendChild(join);
  const memberTitle = el(doc, 'h5', { class: 'panel-title' });
  context.querySelector('[data-haven-region="member-list"]').appendChild(memberTitle);
  const results = el(doc, 'div', { id: 'search-panel' }, [el(doc, 'div', { id: 'search-panel-banner' })]);
  context.appendChild(results);
  const pinClose = el(doc, 'button', { id: 'pinned-close' });
  const pinPanel = el(doc, 'div', { id: 'pinned-panel' }, [pinClose]);
  const confirmation = el(doc, 'div', { class: 'modal-overlay' });
  main.appendChild(pinPanel);
  pins.getBoundingClientRect = () => ({ right: 1151 });
  main.getBoundingClientRect = () => ({ left: 312, right: 1440 });
  pinPanel.offsetParent = main;
  const threadSort = el(doc, 'select', { id: 'threads-list-sort' });
  for (const value of ['latest', 'unread']) {
    const option = el(doc, 'option', { value, 'data-i18n': 'thread_list.sort_' + value });
    option.value = value;
    threadSort.appendChild(option);
  }
  threadSort.value = 'unread';
  main.appendChild(threadSort);
  main.appendChild(confirmation);
  pinPanel.style.display = 'none';
  pins.addEventListener('click', () => { pinPanel.style.display = 'block'; });
  results.style.display = 'none';
  window.app._searchClose = () => { results.style.display = 'none'; FakeMutationObserver.notify(results); };
  const openClose = (button, target, state) => {
    target.classList = { contains: value => target.matches('.' + value) };
    button.addEventListener('click', () => {
      if (target.classList.contains(state)) target.removeAttribute('class');
      else target.setAttribute('class', state);
      FakeMutationObserver.notify(target);
    });
  };
  openClose(toggle, context, 'collapsed');
  openClose(mobile, workspace, 'mobile-right-open');
  // Compare node identity without asking a failed assertion to print the whole document.
  const assertOrder = (actual, expected) => {
    assert.equal(actual.length, expected.length);
    expected.forEach((node, index) => assert.ok(actual[index] === node, `Unexpected header child at index ${index}`));
  };
  const before = snapshot(doc.body);
  const layout = new HabitatLayout();
  layout.start();
  for (const [desktop, phone] of [[true, false], [false, false], [false, true], [false, false]]) {
    media.set(desktop);
    phoneMedia.set(phone);
    const members = head.querySelector('[data-habitat-room-members]');
    const menu = head.querySelector('[data-habitat-channel-menu]');
    const reading = head.querySelector('[data-habitat-reading-tools]');
    const slot = head.querySelector('[data-habitat-header-search]');
    assert.ok(topic.parentNode === (phone ? menu : info));
    assertOrder(head.children, [info, update, voices, box]);
    const dmActions = head.querySelectorAll('[data-habitat-dm-action]');
    assert.deepEqual(dmActions.map(node => node.dataset.habitatDmAction).sort(), ['call', 'plus']);
    assert.ok(dmActions.every(node => node.hidden), 'DM actions stay out of a channel’s tab order');
    assert.equal(members.hidden, desktop);
    assertOrder(voices.children.filter(node => !node.hidden), desktop ? [reading, mobile, call] : [reading, members, mobile, call]);
    assertOrder(box.children, [slot, menu.parentNode]);
    assert.deepEqual(slot.children.map(node => node.id), phone ? ['search-container'] : ['search-container', 'search-toggle-btn']);
    assert.equal(sort.parentNode, results, 'the original sort controls sit above the results');
    // The narrow header field gets a short placeholder; the filter popup keeps the filter hints.
    assert.equal(input.getAttribute('placeholder'), 'Search');
    assert.equal(input.getAttribute('data-i18n-placeholder'), 'habitat.searchPlaceholder');
    assert.equal(!!slot.querySelector('[data-habitat-show-results]'), !desktop, 'tablet and phone can open the results drawer');
    chips.querySelector('[data-habitat-mention-filter]').click();
    assert.equal(tokens.pop(), 'mentions:me');
    assertOrder(reading.children, phone ? [] : [threads, pins]);
    const choices = main.querySelector('[data-habitat-thread-order]').querySelectorAll('input');
    assert.equal(choices[1].checked, true);
    choices[0].checked = true;
    choices[0].value = 'latest';
    choices[0].fire('change');
    assert.equal(threadSort.value, 'latest');
    threadSort.value = 'unread';
    threadSort.fire('change');
    assert.equal(choices[0].checked, false);
    pins.click();
    assert.equal(pinPanel.style.getPropertyValue('--hb-reading-end'), phone ? '' : (289 / 16) + 'rem');
    // A narrow conversation lets Pins reach over the sidebar to stay under its button, as Threads does.
    assert.equal(pinPanel.style.getPropertyValue('--hb-reading-room'), phone ? '' : (312 / 16) + 'rem');
    assert.equal(doc.activeElement, pinClose);
    for (const target of [pins, pinClose, confirmation]) {
      doc.fire('pointerdown', { target });
      assert.equal(pinPanel.style.display, 'block');
    }
    doc.fire('pointerdown', { target: main });
    assert.equal(pinPanel.style.display, 'none');
    if (phone) {
      const sheetName = menu.querySelector('[data-habitat-sheet-name]');
      const quick = menu.querySelector('[data-habitat-quick-tools]');
      assertOrder(menu.children.slice(0, 3), [sheetName, topic, quick]);
      assert.equal(sheetName.textContent, '#habitat');
      assertOrder(quick.children, [searchButton, pins, threads, gallery, join]);
      assert.equal(menu.getAttribute('role'), 'dialog');
      for (const button of quick.children) assert.equal(button.getAttribute('aria-labelledby'),
        button.querySelector('[data-habitat-quick-label]').id);
      assert.deepEqual(quick.children.map(button => button.querySelector('[data-habitat-quick-label]').getAttribute('data-i18n')),
        ['habitat.searchPlaceholder', 'habitat.sheetPins', 'thread_list.title', 'media_gallery.files', 'habitat.join']);
      assert.equal(menu.children.at(-1).children[0].textContent, 'Channel settings');
      channelName.textContent = '#next';
      FakeMutationObserver.notify(channelName);
      assert.equal(sheetName.textContent, '#next');
      const app = window.app;
      const savedChannels = app.channels;
      app.channels = [{ code: app.currentChannel, is_dm: true }];
      channelName.textContent = '@ admin';
      FakeMutationObserver.notify(channelName);
      assert.equal(sheetName.textContent, '@admin');
      assert.equal(info.querySelector('[data-habitat-channel-title]').getAttribute('aria-label'), 'Conversation options, @admin');
      app.channels = savedChannels;
      channelName.textContent = '#habitat';
      FakeMutationObserver.notify(channelName);
    } else {
      assertOrder(menu.children.slice(0, 2), [gallery, join]);
      assert.equal(menu.querySelector('[data-habitat-quick-label]'), null);
    }
    for (const attr of ['title', 'aria-label']) {
      assert.equal(searchButton.getAttribute(attr), phone ? 'Search' : 'Search messages (Ctrl+F)');
      assert.equal(searchButton.getAttribute('data-i18n-' + attr), phone ? 'habitat.searchPlaceholder' : 'header.search_messages');
    }
    const title = info.querySelector('[data-habitat-channel-title]');
    assert.equal(!!title, phone);
    if (title) {
      assert.equal(title.getAttribute('aria-label'), 'Channel options, #habitat');
      title.click();
      menu.parentNode.fire('toggle');
      assert.equal(title.getAttribute('aria-expanded'), 'true');
      doc.fire('keydown', { key: 'Escape' });
      assert.ok(!menu.parentNode.open && doc.activeElement === title);
    }
    // The toggle names what it does, not Haven's "All Members" window.
    assert.match(members.getAttribute('aria-label'), /^(Show|Hide) member list$/);
    assert.equal(members.title, members.getAttribute('aria-label'));
    assert.equal(members.getAttribute('aria-label').startsWith('Hide'), members.getAttribute('aria-pressed') === 'true');
    assert.equal(members.getAttribute('aria-pressed'), String(desktop));
    if (!desktop) {
      members.focus();
      members.click();
      assert.ok(members.parentNode === memberTitle.parentNode);
      if (phone) {
        assert.equal(members.previousElementSibling, memberTitle);
        phoneMedia.set(false);
        assert.equal(members.previousElementSibling, memberTitle, 'rotating to tablet keeps the toggle beside Members');
        phoneMedia.set(true);
        results.style.display = 'flex';
        FakeMutationObserver.notify(results);
        assert.equal(members.parentNode, context, 'results keep their toggle outside the hidden member list');
        results.style.display = 'none';
        FakeMutationObserver.notify(results);
        assert.equal(members.previousElementSibling, memberTitle);
      }
      assert.equal(doc.activeElement, members);
      assert.equal(members.getAttribute('aria-pressed'), 'true');
      members.click();
      assert.equal(members.parentNode, voices, 'closing returns the same focused toggle to the header');
      assert.equal(doc.activeElement, members);
      assert.equal(members.getAttribute('aria-pressed'), 'false');
    }
    assert.equal(call.title, 'Join Voice');
    if (!desktop) {
      // Enter opens the results drawer before Haven has drawn the panel, and keeps
      // its own activation away from the drawer's Close button.
      input.value = 'github';
      const enter = input.fire('keydown', { key: 'Enter' });
      assert.ok(enter.defaultPrevented, 'Enter cannot reach the focused Close button');
      assert.ok(workspace.matches('.mobile-right-open'), 'Enter opens the results drawer');
      search.style.display = 'flex';
      results.style.display = 'flex';
      FakeMutationObserver.notify(results);
      assert.ok(search.parentNode === (phone ? context : slot));
      if (phone) assert.ok(results.previousElementSibling === search);
      mobile.click();
      assert.ok(search.parentNode === slot);
      results.style.display = 'none';
      search.style.display = 'none';
      input.value = '';
    }
  }
  // Keyboard focus opens the same search field as a pointer.
  input.fire('focus');
  assert.equal(search.style.display, 'flex');
  input.fire('keydown', { key: 'h' });
  assert.equal(search.style.display, 'flex');
  assert.equal(doc.activeElement, input);
  input.value = 'from:Ada';
  search.querySelector('[data-habitat-clear-search]').click();
  assert.equal(clears, 1);
  assert.equal(input.value, '');
  assert.equal(doc.activeElement, input);
  assert.equal(search.style.display, 'flex');
  callLabel.textContent = 'Start Call';
  FakeMutationObserver.notify(callLabel);
  assert.equal(call.title, 'Start Call');
  layout._disengage();
  assert.equal(snapshot(doc.body), before);
  assert.equal(FakeMutationObserver.live.size, 0);
  layout.stop();
});

test('the desktop Members switch ignores the old collapse and persists across layout changes', () => {
  const { doc, context, media, data } = buildApp();
  const workspace = doc.getElementById('app');
  workspace.setAttribute('id', 'app-body');
  workspace.classList = { contains: value => workspace.matches('.' + value) };
  context.setAttribute('id', 'right-sidebar');
  context.setAttribute('class', 'right-sidebar collapsed');
  const settings = el(doc, 'div', { id: 'layout-style-subsection' });
  doc.body.appendChild(settings);
  for (const id of ['mobile-users-btn', 'sidebar-toggle-btn']) doc.body.appendChild(el(doc, 'button', { id }));
  const layout = new HabitatLayout();
  layout.start();
  const setting = () => settings.querySelector('[data-habitat-members-setting]');
  const closed = () => context.hasAttribute('data-habitat-dock-closed');
  assert.equal(setting().checked, true);
  assert.equal(settings.querySelector('[data-i18n="habitat.showMemberList"]').textContent, 'Show member list');
  assert.equal(closed(), false);
  setting().checked = false;
  setting().fire('change');
  assert.equal(closed(), true);
  assert.equal(data.get('HabitatLayout/showMembers'), '0');
  media.set(false);
  assert.equal(closed(), false);
  media.set(true);
  assert.equal(setting().checked, false);
  assert.equal(closed(), true);
  doc.documentElement.setAttribute('data-haven-layout-editing', '1');
  doc.fire('haven:layout-editing', { detail: { active: true, owner: 'HabitatLayout' } });
  assert.equal(closed(), true);
  doc.documentElement.removeAttribute('data-haven-layout-editing');
  doc.fire('haven:layout-editing', { detail: { active: false, owner: 'HabitatLayout' } });
  setting().checked = true;
  setting().fire('change');
  assert.equal(closed(), false);
  assert.equal(data.get('HabitatLayout/showMembers'), '1');
  layout.stop();
  assert.equal(settings.children.length, 0);
});

test('DM headers keep their own actions while the main dock follows the partner or group', async t => {
  const { doc, media, phoneMedia, context } = buildApp();
  const title = el(doc, 'h3', { id: 'channel-header-name' });
  title.textContent = '@ Ada';
  const info = el(doc, 'div', { class: 'channel-info' }, [title]);
  const buttons = (...ids) => ids.map(id => el(doc, 'button', { id }));
  const [mobile, nativeCall, pins, search, encryption] = buttons('mobile-users-btn', 'voice-join-btn',
    'pinned-toggle-btn', 'search-toggle-btn', 'e2e-menu-btn');
  const box = el(doc, 'div', { id: 'header-actions-box' }, [pins, search, encryption]);
  const head = region(doc, 'channel-header', [info, box, el(doc, 'div', { class: 'voice-controls' }, [mobile, nativeCall])]);
  doc.body.appendChild(head);
  const workspace = doc.getElementById('app');
  workspace.setAttribute('id', 'app-body');
  workspace.classList = { contains: value => workspace.matches('.' + value) };
  context.setAttribute('id', 'right-sidebar');
  context.classList = { contains: value => context.matches('.' + value) };
  const nativeToggle = buttons('sidebar-toggle-btn')[0];
  context.appendChild(nativeToggle);
  nativeToggle.addEventListener('click', () => {
    if (context.matches('.collapsed')) context.removeAttribute('class');
    else context.setAttribute('class', 'collapsed');
    FakeMutationObserver.notify(context);
  });
  const roster = doc.querySelector('[data-haven-region="member-list"]');
  const participant = el(doc, 'div', { 'data-user-id': '2' });
  roster.appendChild(participant);
  const [expand, close] = buttons('dm-pip-fullscreen', 'dm-pip-close');
  const pipName = el(doc, 'span', { id: 'dm-pip-title' });
  const nativeFace = el(doc, 'div', { id: 'dm-pip-avatar-wrap' });
  const nativeDot = el(doc, 'span', { class: 'dm-pip-status-dot' });
  nativeFace.appendChild(nativeDot);
  const pip = el(doc, 'div', { class: 'dm-pip-header' }, [nativeFace, pipName, expand, close]);
  doc.body.appendChild(pip);
  const searchInput = el(doc, 'input', { id: 'search-input' });
  const searchBox = el(doc, 'div', { id: 'search-container' }, [searchInput, ...buttons('search-close-btn')]);
  const pinClose = buttons('pinned-close')[0];
  const pinPanel = el(doc, 'div', { id: 'pinned-panel' }, [pinClose]);
  doc.body.appendChild(searchBox);
  doc.body.appendChild(pinPanel);
  const original = snapshot(doc.body);
  const partner = { id: 2, username: 'Ada' };
  const direct = { code: 'pair', is_dm: 1, dm_target: partner };
  const group = { code: 'group', is_dm: 1, is_group: 1, name: 'Design', dm_target: partner,
    group_members: [{ id: 1 }, partner], group_pending: [{ id: 3 }] };
  const live = { ...partner, avatar: '/uploads/ada.png', statusText: 'Drawing', online: true };
  const visits = [];
  const methods = module => {
    const file = fs.readFileSync(path.join(ROOT, 'public/js/modules/app-' + module + '.js'), 'utf8');
    return Function('HabitatSurface', file.replace(/^import .*;$/m, '').replace('export default', 'return'))({ wait() {} });
  };
  const app = Object.assign(window.app, {
    currentChannel: 'pair', _activeDMPip: 'group', user: { id: 1 }, channels: [direct, group],
    _onlineByChannel: new Map([['pair', [live]]]), _groupName: ch => ch.name, _getNickname: (_, name) => name,
    _getUserColor: () => 'jade', _voiceJoinAvailable: methods('voice')._voiceJoinAvailable, _hasPerm: p => p === 'use_voice',
    _joinVoice: code => visits.push(['call', code]),
    _openGroupPicker: options => visits.push(['invite', options.code]), socket: { emit: (...args) => visits.push(args) },
    switchChannel(code) { this.currentChannel = code; },
    _closeDMPiP() { this._activeDMPip = null; }
  });
  const stored = new Map([['habitat_profile_note_1_2', 'Earlier note']]);
  const storage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => stored.get(key), setItem: (key, value) => stored.set(key, value), removeItem: key => stored.delete(key)
  } });
  t.after(() => {
    if (storage) Object.defineProperty(globalThis, 'localStorage', storage);
    else delete globalThis.localStorage;
  });
  const listeners = new EventEmitter();
  app.socket.connected = true;
  app.socket.on = listeners.on.bind(listeners);
  app.socket.off = listeners.off.bind(listeners);
  app._applyProfileTheme = (card, theme) => card.setAttribute('class', theme ? 'has-profile-theme' : '');
  app._paintProfileBanner = (banner, color) => banner.style.setProperty('--profile-banner', color);
  app._safeHexColor = value => value;
  app._setProfileBannerImage = () => {};
  app._fmtDate = () => 'Jan 2, 2025';
  app.serverSettings = { server_name: 'Garden' };
  let retryProfile;
  globalThis.HabitatSurface = { wait(panel, key, retry, socket, offlineRole) {
    assert.equal(offlineRole, 'status');
    assert.equal(key, 'habitat.profileFailed');
    retryProfile = retry;
    panel.replaceChildren();
  } };
  t.after(() => { delete globalThis.HabitatSurface; });
  methods('pip-panels')._bindThreadAndDmPanels.call(app);
  window.t = key => key;
  const layout = new HabitatLayout();
  layout.start();
  const action = (host, key) => host.querySelector('[data-habitat-dm-action="' + key + '"]');
  const status = host => host.querySelector('[data-habitat-dm-status]').textContent;
  const face = host => host.querySelector('[data-habitat-header-avatar]');
  const mainDot = () => face(info).querySelector('.habitat-presence-dot');
  assert.equal(info.querySelector('[data-habitat-dm-heading-text] h3').textContent, 'Ada');
  assert.equal(status(info), 'Drawing');
  assert.equal(mainDot().getAttribute('aria-label'), 'app.profile.online');
  assert.equal(mainDot().getAttribute('role'), 'img');
  assert.equal(face(info).querySelector('img').src, '/uploads/ada.png');
  const panel = doc.getElementById('habitat-dm-profile');
  const toggle = head.querySelector('[data-habitat-room-members]');
  assert.deepEqual(visits.splice(0), [['get-user-profile', { userId: 2, habitatDock: true }]]);
  assert.equal(toggle.hidden, false);
  assert.equal(toggle.title, 'Hide user profile');
  assert.equal(panel.hidden, false);
  assert.equal(panel.nextElementSibling, roster);
  retryProfile();
  assert.deepEqual(visits.splice(0), [['get-user-profile', { userId: 2, habitatDock: true }]]);
  const profile = { ...partner, username: 'ada', displayName: 'Ada', bio: 'A < B', createdAt: '2025-01-02',
    bannerColor: '#123456', profileTheme: { top: '#123456', bottom: '#654321' } };
  listeners.emit('user-profile', profile);
  assert.equal(panel.querySelector('.profile-popup-status-text').textContent, 'Drawing');
  assert.equal(panel.querySelector('.profile-popup-bio').textContent, 'A < B');
  assert.equal(panel.querySelector('.profile-popup-username').textContent, '@ada');
  assert.equal(panel.querySelector('.profile-popup-join-date').textContent, 'Jan 2, 2025');
  assert.equal(panel.querySelector('.profile-popup-server').textContent, 'Garden');
  assert.ok(panel.matches('.has-profile-theme'));
  assert.equal(panel.querySelector('.profile-popup-banner').style.getPropertyValue('--profile-banner'), '#123456');
  const full = panel.querySelector('[data-i18n="habitat.fullProfile"]');
  assert.equal(full.textContent, 'View full profile');
  full.click();
  assert.equal(app._profilePopupAnchor, full);
  assert.deepEqual(visits.pop(), ['get-user-profile', { userId: 2 }]);
  const note = panel.querySelector('textarea');
  assert.equal(panel.getAttribute('aria-label'), 'Ada');
  assert.equal(doc.getElementById(note.getAttribute('aria-describedby')).textContent, HabitatLayout.TEXT.en.noteHint);
  assert.equal(note.id, 'habitat-dm-note');
  assert.equal(note.value, 'Earlier note');
  note.value = 'Garden plans';
  note.fire('input');
  assert.equal(stored.get('habitat_profile_note_1_2'), 'Garden plans');
  listeners.emit('user-profile', profile);
  assert.equal(note, panel.querySelector('textarea'), 'a duplicate reply preserves the active editor');
  // Saved trimmed, like the profile card, while the field keeps what is typed.
  note.value = '  Garden plans ';
  note.fire('input');
  assert.equal(stored.get('habitat_profile_note_1_2'), 'Garden plans');
  assert.equal(note.value, '  Garden plans ');
  // A note edited on the profile card shows here without refocusing the field.
  doc.activeElement = null;
  Object.assign(app, { _closeProfilePopup() {}, _showPromptModal: async () => ' From the card ' });
  const card = el(doc, 'div', {}, [el(doc, 'div', { class: 'profile-popup-details' }), el(doc, 'div', { class: 'profile-popup-actions' })]);
  layout._profileActions(card, 2, false);
  card.querySelector('[data-habitat-profile-action="note"]').click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(stored.get('habitat_profile_note_1_2'), 'From the card');
  assert.equal(note.value, 'From the card');
  // A language change redraws the panel without taking the member out of the note.
  note.focus();
  note.value = 'Half typed ';
  doc.fire('haven:localechange');
  const redrawn = panel.querySelector('textarea');
  assert.notEqual(redrawn, note);
  assert.equal(doc.activeElement, redrawn);
  assert.equal(redrawn.value, 'Half typed ');
  // Without storage each keystroke fails, but the error shows once.
  const toasts = [];
  app._showToast = (text, kind) => toasts.push(kind);
  const working = globalThis.localStorage;
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); }, removeItem: () => { throw new Error('blocked'); }
  } });
  for (const text of ['a', 'ab', 'abc']) { redrawn.value = text; redrawn.fire('input'); }
  assert.deepEqual(toasts, ['error']);
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: working });
  stored.set('habitat_profile_note_1_2', 'Garden plans');
  listeners.emit('user-profile', profile);
  face(info).click();
  assert.equal(app._profilePopupAnchor, face(info));
  assert.deepEqual(visits.pop(), ['get-user-profile', { userId: 2 }]);
  assert.equal(head.querySelector('[data-habitat-room-members]').getAttribute('aria-controls'), 'right-sidebar');
  assert.equal(roster.contains(participant), true);
  for (const button of [nativeCall, pins, search, encryption]) assert.ok(head.contains(button));
  assert.ok(action(head, 'plus').hidden);
  assert.ok(action(head, 'call').hidden, 'desktop uses the native button');
  assert.equal(status(pip), '2 members', 'pending invitees are not counted');
  assert.ok(face(pip).hidden, 'a group cannot open an arbitrary member as its partner');
  assert.ok(!pip.querySelector('[data-habitat-header-group]').hidden);
  action(pip, 'plus').click();
  action(pip, 'call').click();
  assert.deepEqual(visits, [['invite', 'group'], ['call', 'group']]);
  assert.equal(app.currentChannel, 'pair');
  assert.ok(pip.contains(expand) && pip.contains(close) && pip.contains(nativeDot));
  live.statusText = '';
  live.status = 'away';
  doc.fire('haven:presence-change', { detail: { channelCode: direct.code } });
  assert.ok(panel.querySelector('.profile-popup-status-text').hidden);
  assert.equal(status(info), 'app.profile.away');
  assert.equal(mainDot().getAttribute('class'), 'habitat-presence-dot away');
  assert.equal(mainDot().title, status(info));
  app._memberById = () => live;
  app._onlineByChannel.set('pair', []);
  doc.fire('haven:presence-change', { detail: { channelCode: direct.code } });
  assert.equal(status(info), 'app.profile.offline', 'an empty DM roster supersedes other channels');
  assert.equal(mainDot().getAttribute('aria-label'), status(info));
  toggle.click();
  assert.equal(panel.hidden, true);
  assert.equal(toggle.title, 'Show user profile');
  toggle.click();
  assert.equal(panel.hidden, false);
  app._activeDMPip = 'pair';
  app.currentChannel = 'group';
  group.group_pending = Array(48).fill({});
  FakeMutationObserver.notify(pipName);
  assert.equal(panel.hidden, true);
  assert.equal(toggle.hidden, true);
  listeners.emit('user-profile', profile);
  assert.equal(panel.children.length, 0, 'a late partner profile cannot replace a group roster');
  assert.equal(status(pip), 'app.profile.offline');
  assert.deepEqual(face(pip).querySelectorAll('.dm-pip-status-dot, .habitat-presence-dot'), [nativeDot]);
  assert.ok(!face(pip).hidden && action(pip, 'plus').hidden);
  assert.ok(action(head, 'plus').hidden, 'a full group cannot take another invite');
  const notes = { code: 'notes', is_dm: 1, is_self_dm: 1, dm_target: { id: 1, username: 'Kim' } };
  app.channels.push(notes);
  app._activeDMPip = notes.code;
  app.userStatus = 'invisible';
  app.socket.connected = true;
  FakeMutationObserver.notify(pipName);
  assert.equal(status(pip), 'app.profile.invisible');
  app.userStatusText = 'Taking a break';
  doc.fire('haven:presence-change', { detail: { userId: 1 } });
  assert.equal(status(pip), 'Taking a break');
  app.userStatusText = '';
  app.socket.connected = false;
  doc.fire('haven:presence-change', { detail: { userId: 1 } });
  assert.equal(status(pip), 'app.profile.offline');
  app._activeDMPip = 'pair';
  FakeMutationObserver.notify(pipName);
  media.set(false);
  const add = action(head, 'plus');
  group.group_pending = [];
  FakeMutationObserver.notify(title);
  assert.ok(!add.hidden && add.parentNode === nativeCall.parentNode, 'tablet keeps Add People in the header');
  phoneMedia.set(true);
  const sheet = head.querySelector('[data-habitat-channel-menu]');
  encryption.click();
  assert.ok(sheet.parentNode.open);
  sheet.parentNode.fire('toggle');
  doc.fire('keydown', { key: 'Escape' });
  assert.equal(doc.activeElement, encryption);
  assert.ok(add.parentNode === head.querySelector('[data-habitat-channel-menu]'), 'phone offers Add People in the sheet');
  add.click();
  assert.deepEqual(visits.pop(), ['invite', 'group']);
  phoneMedia.set(false);
  assert.ok(add.parentNode === nativeCall.parentNode, 'leaving the phone layout restores the same action');
  phoneMedia.set(true);
  assert.ok(!action(head, 'call').hidden);
  action(head, 'call').click();
  assert.deepEqual(visits.pop(), ['call', 'group']);
  direct.voice_enabled = 0;
  FakeMutationObserver.notify(title);
  assert.ok(!action(head, 'call').hidden && action(pip, 'call').hidden, 'voice availability follows each DM code');
  app._hasPerm = () => false;
  FakeMutationObserver.notify(title);
  assert.ok(action(head, 'call').hidden && action(pip, 'call').hidden);
  app.currentChannel = 'public';
  FakeMutationObserver.notify(title);
  assert.ok(info.querySelector('[data-habitat-dm-heading]').hidden);
  expand.click();
  assert.equal(app._activeDMPip, null);
  assert.equal(app.currentChannel, 'pair', 'expanding targets the PiP conversation');
  Object.assign(app, methods('search'), methods('message-tools'), { _searchState: {}, _searchInit() {},
    _searchRenderPanel() {}, _sfpSync() {}, _searchDmCacheLocally: query => visits.push(query) });
  methods('ui')._bindSearchAndPins.call(app);
  let finishKeys;
  app.switchChannel = (code, options) => {
    assert.equal(options.focusComposer, false);
    app.currentChannel = code;
    app._openingView = Symbol();
    return new Promise(resolve => { finishKeys = resolve; });
  };
  const choose = (code, id) => {
    app._activeDMPip = code;
    const more = action(pip, 'more');
    more.click();
    const menu = pip.querySelector('[data-habitat-menu="dm-pip"]');
    const row = menu.querySelector('[data-habitat-open-dm-tool="' + id + '"]');
    assert.match(row.getAttribute('aria-label'), /media.open_full_pane/);
    menu.fire('click', { target: row });
    assert.equal(app._activeDMPip, null);
    assert.equal(app.currentChannel, code);
    assert.equal(menu.hidden, true);
  };
  choose('group', 'pinned-toggle-btn');
  assert.notEqual(pinPanel.style.display, 'block');
  finishKeys();
  await Promise.resolve();
  assert.equal(pinPanel.style.display, 'block');
  assert.deepEqual(visits.pop(), ['get-pinned-messages', { code: 'group' }]);
  assert.equal(doc.activeElement, pinClose);
  choose('pair', 'search-toggle-btn');
  finishKeys();
  await Promise.resolve();
  assert.equal(doc.activeElement, searchInput);
  app._searchRun('jade');
  assert.equal(app._searchState['dm:pair'].query, 'jade');
  assert.equal(visits.pop(), 'jade', 'search uses the expanded DM’s local cache');
  choose('pair', 'search-toggle-btn');
  finishKeys();
  await Promise.resolve();
  assert.equal(searchBox.style.display, 'flex', 'restored search is focused without toggling it closed');
  pinPanel.style.display = 'none';
  choose('group', 'pinned-toggle-btn');
  app.currentChannel = 'public';
  finishKeys();
  await Promise.resolve();
  assert.equal(pinPanel.style.display, 'none', 'an intervening channel switch cancels the requested action');
  searchBox.style.display = 'none';
  choose('pair', 'search-toggle-btn');
  app._openingView = Symbol();
  finishKeys();
  await Promise.resolve();
  assert.equal(searchBox.style.display, 'none', 'leaving and returning to the same code cancels stale intent');
  app._activeDMPip = 'group';
  close.click();
  assert.equal(app._activeDMPip, null);
  assert.equal(app.currentChannel, 'pair', 'closing the pop-out preserves the main chat');
  layout.stop();
  assert.equal(listeners.listenerCount('user-profile'), 0);
  assert.equal(snapshot(doc.body), original);
  assert.equal(FakeMutationObserver.live.size, 0);
});

test('calendar labels follow the member timezone across prepends and deletions without adding feed rows', () => {
  const { doc } = buildApp();
  doc.body.appendChild(el(doc, 'h3', { id: 'channel-header-name' }));
  const list = region(doc, 'message-list');
  list.setAttribute('id', 'messages');
  doc.body.appendChild(list);
  window.app._userTimeZone = () => 'America/New_York';
  const row = time => el(doc, 'div', { class: 'message', 'data-time': time });
  const first = row('2025-01-02T02:00:00Z');
  const second = row('2025-01-02T05:01:00Z');
  list.appendChild(first);
  list.appendChild(second);
  const layout = new HabitatLayout();
  layout.start();
  const label = node => node.querySelector('.habitat-day-divider');
  assert.ok(label(first) && label(second));
  assert.notEqual(label(first).textContent, label(second).textContent);
  const older = row('2025-01-02T01:00:00Z');
  list.prepend(older);
  FakeMutationObserver.notify(list);
  assert.ok(label(older));
  assert.equal(label(first), null);
  assert.deepEqual(list.children, [older, first, second]);
  older.remove();
  FakeMutationObserver.notify(list);
  assert.ok(label(first));
  layout.stop();
  assert.equal(list.querySelector('.habitat-day-divider'), null);
});

test('the room join action follows the call even when the channel title stays put', () => {
  const { doc, api } = buildApp();
  api.currentChannel = 'lobi';
  Object.assign(window.app, { _canUseVoice: () => true, _isVoiceOnlyChannel: () => true });
  const title = el(doc, 'h3', { id: 'channel-header-name' });
  title.textContent = '# Lobi';
  const indicator = el(doc, 'div', { id: 'voice-active-indicator' });
  doc.body.appendChild(title);
  doc.body.appendChild(indicator);
  doc.body.appendChild(region(doc, 'message-list'));
  const layout = new HabitatLayout();
  layout.start();
  const join = doc.querySelector('[data-habitat-join-room]');
  const root = doc.documentElement;
  assert.equal(join.hidden, false);
  // The root flag replaces a body:has() that every hidden toggle on the page re-checked.
  assert.ok(root.hasAttribute('data-habitat-room-join'), 'the header copy of Join stands aside');
  window.app.voice = { inVoice: true, currentChannel: 'lobi' };
  FakeMutationObserver.notify(indicator);
  assert.equal(join.hidden, true);
  assert.ok(!root.hasAttribute('data-habitat-room-join'));
  window.app.voice.currentChannel = 'oyun';
  FakeMutationObserver.notify(indicator);
  assert.equal(join.hidden, false);
  assert.ok(root.hasAttribute('data-habitat-room-join'));
  layout.stop();
  assert.ok(!root.hasAttribute('data-habitat-room-join'));
  assert.match(HabitatLayout.CSS, /html\[data-habitat-layout\]\[data-habitat-room-join\] \.channel-header #voice-join-btn \{/);
});

test('a pre-join preview keeps six faces by member ID, counts overflow and yields to roster recovery', () => {
  const { doc, api } = buildApp();
  api.currentChannel = 'lobi';
  Object.assign(window.app, { _isVoiceOnlyChannel: () => true, _canUseVoice: () => true });
  const channels = doc.getElementById('channel-list');
  const rows = el(doc, 'div', { class: 'channel-voice-users' });
  channels.appendChild(el(doc, 'div', { class: 'channel-item', 'data-code': 'lobi' }));
  channels.appendChild(rows);
  const states = ['Offline', 'Away', 'Do Not Disturb', 'Online', 'Invisible', 'Offline'];
  const person = (id, photo = id) => el(doc, 'div', { class: 'channel-voice-user', 'data-user-id': id, 'data-username': 'Member ' + id }, [
    el(doc, 'span', { 'data-habitat-face': '', 'data-habitat-avatar-id': id }, [
      el(doc, 'img', { src: '/uploads/' + photo }), el(doc, 'span', { class: 'habitat-presence-dot', 'aria-label': states[id - 1] || 'Online' })
    ])
  ]);
  for (let id = 1; id <= 8; id++) rows.appendChild(person(id));
  const leaving = person(9);
  leaving.setAttribute('data-habitat-leave', '');
  rows.appendChild(leaving);
  const originalRows = [...rows.children];
  doc.body.appendChild(el(doc, 'h3', { id: 'channel-header-name' }));
  doc.body.appendChild(region(doc, 'message-list'));
  const roster = el(doc, 'div', { id: 'voice-users' });
  doc.body.appendChild(roster);
  const before = snapshot(doc.body);
  const layout = new HabitatLayout();
  layout.start();
  const preview = doc.querySelector('[data-habitat-room-faces]');
  const people = doc.querySelector('[data-habitat-room-people]');
  const faces = () => preview.querySelectorAll('[data-habitat-face]');
  const originals = faces();
  assert.equal(preview.getAttribute('role'), 'img');
  assert.equal(preview.getAttribute('aria-label'), states.map((state, i) => `Member ${i + 1}, ${state}`).join(' · '));
  assert.equal(people.getAttribute('role'), 'status');
  assert.equal(people.textContent, '8 people are here');
  assert.deepEqual(originals.map(face => face.dataset.habitatAvatarId), ['1', '2', '3', '4', '5', '6']);
  assert.equal(preview.children.at(-1).textContent, '+2');
  assert.notEqual(originals[0], rows.querySelector('[data-habitat-face]'));
  assert.equal(originals[0].querySelector('img').getAttribute('src'), '/uploads/1');
  rows.replaceChildren(...[2, 1, 3, 4].map(id => person(id, id === 4 ? 'new' : id)));
  FakeMutationObserver.notify(channels);
  assert.equal(people.textContent, '4 people are here');
  assert.equal(preview.children.length, 4);
  assert.deepEqual(faces().slice(0, 3), [originals[1], originals[0], originals[2]]);
  assert.equal(faces()[3].querySelector('img').getAttribute('src'), '/uploads/new');
  const newRow = person(10);
  const newFace = newRow.firstElementChild;
  newFace.remove();
  rows.appendChild(newRow);
  FakeMutationObserver.notify(roster);
  assert.equal(people.textContent, '5 people are here');
  newRow.appendChild(newFace);
  FakeMutationObserver.notify(channels, [{ target: newRow, addedNodes: [newFace], removedNodes: [] }]);
  assert.equal(faces().at(-1).dataset.habitatAvatarId, '10');
  const broken = faces().at(-1).querySelector('img');
  preview.fire('error', { target: broken });
  assert.equal(faces().at(-1).querySelector('img'), null);

  const retry = el(doc, 'button');
  let retries = 0;
  retry.addEventListener('click', () => retries++);
  roster.appendChild(el(doc, 'div', { 'data-surface': 'failed' }, [retry]));
  FakeMutationObserver.notify(roster);
  assert.equal(preview.hidden, true);
  people.querySelector('button').click();
  assert.equal(retries, 1);
  roster.replaceChildren();
  rows.replaceChildren();
  FakeMutationObserver.notify(roster);
  assert.equal(preview.children.length, 0);
  assert.equal(people.textContent, 'No one is here yet. Be the first in.');
  rows.replaceChildren(...originalRows);
  layout._disengage(false);
  assert.equal(snapshot(doc.body), before);
  layout.stop();
});

test('explicit voice room re-entry settles from the voice bar without another title or indicator change', async () => {
  const { doc, api, call } = buildApp();
  const voice = { inVoice: false, currentChannel: null };
  const room = 'lobi';
  api.currentChannel = room;
  let requested = false;
  Object.assign(window.app, {
    currentChannel: room, voice, _canUseVoice: () => true, _isVoiceOnlyChannel: () => true,
    _joinVoice() { requested = true; }
  });
  const title = el(doc, 'h3', { id: 'channel-header-name' });
  title.textContent = '# Lobi';
  const indicator = el(doc, 'div', { id: 'voice-active-indicator' });
  indicator.style.display = 'none';
  const share = el(doc, 'div', { class: 'screen-share-tile', id: 'share-1' });
  const streams = region(doc, 'screen-shares', [share]);
  const area = region(doc, 'message-area', [streams, region(doc, 'message-list')]);
  doc.body.appendChild(title);
  doc.body.appendChild(indicator);
  doc.body.appendChild(area);
  const before = snapshot(doc.body);
  const layout = new HabitatLayout();
  layout.start();
  const join = doc.querySelector('[data-habitat-join-room]');
  const intro = join.parentNode;
  assert.equal(join.hidden, false);
  join.fire('click');
  assert.ok(requested);

  // The header has already settled. Only the connected bar delivers a mutation.
  Object.assign(voice, { inVoice: true, currentChannel: room });
  call(true);
  assert.ok(join.hidden, 'the live call retires the join action');
  assert.ok(intro.hidden);
  const stage = area.querySelector('[data-habitat-call-stage]');
  assert.ok(stage?.hasAttribute('data-habitat-voice-room'));
  assert.ok(stage.contains(share), 'the original shared screen is in the full-height stage');
  assert.match(HabitatLayout.CSS, /\[data-habitat-call-stage\]\[data-habitat-voice-room\] \{ flex: 1 1 auto; height: auto;/);

  voice.currentChannel = 'other';
  call(true);
  assert.equal(join.hidden, false, 'moving the call leaves the displayed room available');
  assert.equal(area.querySelector('[data-habitat-call-stage]'), null);
  voice.currentChannel = room;
  call(true);
  assert.ok(join.hidden);
  Object.assign(voice, { inVoice: false, currentChannel: null });
  doc.body.focus();
  call(false);
  assert.equal(join.hidden, false);
  assert.equal(intro.hidden, false);
  assert.equal(area.querySelector('[data-habitat-call-stage]'), null);
  await Promise.resolve();
  assert.equal(doc.activeElement, join, 'leaving the call hands focus to the room\'s Join');
  layout.stop();
  assert.equal(snapshot(doc.body), before);
});

test('a room heading follows the start of history without adding a row to the feed', () => {
  const { doc, api } = buildApp();
  api.socket = new EventEmitter();
  const title = el(doc, 'h3', { id: 'channel-header-name' });
  title.textContent = '# oyun';
  const first = el(doc, 'div', { 'data-msg-id': '1' });
  const feed = region(doc, 'message-list', [first]);
  feed.setAttribute('id', 'messages');
  doc.body.appendChild(title);
  doc.body.appendChild(feed);
  const layout = new HabitatLayout();
  layout.start();
  const preface = doc.querySelector('[data-habitat-history-preface]');
  assert.ok(preface.hidden);
  assert.equal(feed.getAttribute('data-habitat-history-title'), '');
  window.app._noMoreHistory = true;
  for (const state of ['pending', 'loading', 'failed', 'ready']) {
    feed.setAttribute('data-history', state);
    FakeMutationObserver.notify(feed);
    assert.equal(feed.getAttribute('data-habitat-history-title'), '');
    assert.equal(feed.getAttribute('data-habitat-history-hint'), '');
  }
  feed.setAttribute('data-history', 'start');
  FakeMutationObserver.notify(feed);
  assert.equal(feed.getAttribute('data-habitat-history-title'), 'Welcome to #oyun!');
  assert.equal(feed.getAttribute('data-habitat-history-hint'), 'This is the start of the #oyun channel.');
  assert.equal(preface.nextSibling, feed);
  assert.equal(preface.hidden, false);
  assert.equal(preface.children[0].tagName, 'h2');
  assert.equal(preface.children[0].textContent, 'Welcome to #oyun!');
  assert.equal(preface.children[1].textContent, feed.getAttribute('data-habitat-history-hint'));
  doc.documentElement.lang = 'tr';
  doc.fire('haven:localechange');
  assert.equal(preface.children[0].textContent, '#oyun kanalına hoş geldin!');
  assert.equal(preface.children[1].textContent, 'Burası #oyun kanalının başlangıcı.');
  assert.equal(preface.children[1].textContent, feed.getAttribute('data-habitat-history-hint'));
  doc.documentElement.lang = 'en';
  doc.fire('haven:localechange');
  feed.setAttribute('class', 'forum-view');
  FakeMutationObserver.notify(feed);
  assert.ok(preface.hidden);
  feed.removeAttribute('class');
  feed.replaceChildren();
  FakeMutationObserver.notify(feed);
  assert.ok(preface.hidden);
  feed.appendChild(first);
  FakeMutationObserver.notify(feed);
  assert.equal(preface.hidden, false);
  assert.deepEqual(feed.children, [first]);
  const intro = feed.nextSibling;
  assert.equal(intro.querySelector('h2').textContent, feed.getAttribute('data-habitat-history-title'));
  doc.body.setAttribute('class', 'viewing-dm');
  api.currentChannel = 'dm';
  window.app.channels = [{ code: 'dm', is_dm: true, dm_target: { id: 4, username: 'Ela' } }];
  window.app._getUserColor = () => 'teal';
  title.textContent = '@ Ela Kaya';
  FakeMutationObserver.notify(title);
  assert.deepEqual(feed.children, [first], 'pagination still sees the original message');
  assert.equal(first.firstElementChild, intro, 'the card scrolls with the start of history');
  for (const type of ['click', 'dblclick', 'contextmenu']) assert.ok(intro.fire(type).stopped);
  assert.equal(feed.getAttribute('data-habitat-history-title'), '', 'only the actual card supplies the name');
  assert.equal(intro.querySelector('h2').textContent, 'Ela Kaya');
  const username = intro.querySelector('[data-habitat-dm-username]');
  assert.ok(username.hidden, 'a display name is never presented as an account handle');
  window.app.channelMembers = [{ id: 4, loginName: 'ekaya' }];
  window.app._channelMembersCode = 'dm';
  api.socket.emit('channel-members', { channelCode: 'other', members: window.app.channelMembers });
  assert.ok(username.hidden);
  api.socket.emit('channel-members', { channelCode: 'dm', members: window.app.channelMembers });
  assert.equal(username.textContent, '@ekaya');
  assert.equal(intro.querySelector('p').textContent, 'This is the beginning of your direct message history with Ela Kaya.');
  assert.equal(intro.querySelector('[data-habitat-face]').getAttribute('data-habitat-avatar-id'), '4');
  window.app._onlineByChannel = new Map([['dm', [{ id: 4, avatar: '/uploads/ela.png' }]]]);
  doc.fire('haven:presence-change', { detail: { channelCode: 'dm' } });
  assert.equal(intro.querySelector('img').src, '/uploads/ela.png', 'a late photo replaces the initial');
  const button = intro.querySelector('[data-habitat-intro-profile]');
  let opened;
  layout._openDmProfile = (userId, anchor) => { opened = { userId, anchor }; };
  button.click();
  assert.deepEqual(opened, { userId: 4, anchor: button });
  const redrawn = el(doc, 'li', { 'data-msg-id': '2', 'data-time': '2026-06-11T12:00:00Z' });
  feed.replaceChildren(redrawn);
  FakeMutationObserver.notify(feed);
  assert.equal(redrawn.firstElementChild, intro);
  assert.ok(intro.nextSibling.matches('.habitat-day-divider'));
  doc.documentElement.lang = 'tr';
  doc.fire('haven:localechange');
  assert.match(intro.querySelector('p').textContent, /Ela Kaya ile özel mesaj geçmişin/);
  assert.equal(feed.getAttribute('data-habitat-history-hint'), '');
  assert.ok(preface.hidden, 'the DM card already supplies its translated hint');
  window.app._noMoreHistory = false;
  FakeMutationObserver.notify(feed);
  assert.equal(feed.nextSibling, intro, 'a trimmed DM page retires the card');
  assert.equal(feed.getAttribute('data-habitat-history-title'), '');
  assert.ok(preface.hidden);
  feed.replaceChildren(el(doc, 'details', { class: 'dm-privacy', 'data-channel': 'dm' }));
  feed.setAttribute('data-history', 'empty');
  window.app._noMoreHistory = true;
  FakeMutationObserver.notify(feed);
  assert.equal(feed.nextSibling, intro);
  assert.equal(button.hidden, false, 'the empty DM has the same profile action');
  api.currentChannel = 'group';
  window.app.channels.push({ code: 'group', is_dm: true, is_group: true });
  title.textContent = '👥 Friends';
  FakeMutationObserver.notify(title);
  assert.ok(button.hidden, 'a group has no individual profile');
  assert.ok(intro.querySelector('[data-habitat-dm-username]').hidden);
  assert.ok(intro.querySelector('[data-habitat-dm-group]'));
  feed.replaceChildren(redrawn);
  feed.setAttribute('data-history', 'start');
  FakeMutationObserver.notify(feed);
  assert.equal(redrawn.firstElementChild, intro, 'a group starts with its own name and mark');
  assert.equal(intro.querySelector('h2').textContent, 'Friends');
  layout.stop();
  assert.equal(redrawn.children.length, 0);
  assert.equal(api.socket.listenerCount('channel-members'), 0);
  assert.ok(!feed.hasAttribute('data-habitat-history-title'));
  assert.ok(!feed.hasAttribute('data-habitat-history-hint'));
  assert.ok(!feed.hasAttribute('data-habitat-dm-start'));
});

test('DM privacy follows the introduction, leaves long history reachable and restores native order', () => {
  const { doc, api } = buildApp();
  doc.body.setAttribute('class', 'viewing-dm');
  api.currentChannel = 'group';
  window.app.channels = [{ code: 'group', is_dm: true, is_group: true }];
  const title = el(doc, 'h3', { id: 'channel-header-name' });
  title.textContent = 'Group';
  const row = el(doc, 'li', { 'data-msg-id': '3' });
  const notice = () => el(doc, 'details', { class: 'dm-privacy', 'data-channel': 'group' });
  const original = notice();
  const feed = region(doc, 'message-list', [original, row]);
  feed.setAttribute('data-history', 'ready');
  doc.body.appendChild(title);
  doc.body.appendChild(feed);
  const layout = new HabitatLayout();
  layout.start();
  assert.deepEqual(feed.children, [row]);
  assert.equal(original.parentNode, row);
  window.app._noMoreHistory = true;
  feed.setAttribute('data-history', 'start');
  FakeMutationObserver.notify(feed);
  const intro = row.firstElementChild;
  assert.equal(original.parentNode, intro);
  const fresh = notice();
  feed.replaceChildren(fresh);
  feed.setAttribute('data-history', 'empty');
  FakeMutationObserver.notify(feed);
  assert.equal(feed.nextSibling, intro);
  assert.equal(original.parentNode, null);
  assert.equal(fresh.parentNode, intro);
  api.currentChannel = 'second';
  window.app.channels.push({ code: 'second', is_dm: true, is_group: true });
  title.textContent = 'Another group';
  FakeMutationObserver.notify(title);
  assert.equal(fresh.parentNode, null);
  const next = el(doc, 'details', { class: 'dm-privacy', 'data-channel': 'second' });
  feed.replaceChildren(next, row);
  feed.setAttribute('data-history', 'start');
  FakeMutationObserver.notify(feed);
  assert.equal(next.parentNode, row.firstElementChild);
  layout.stop();
  assert.deepEqual(feed.children, [next, row]);
  layout.start();
  const lastRender = el(doc, 'details', { class: 'dm-privacy', 'data-channel': 'second' });
  feed.replaceChildren(lastRender);
  layout.stop();
  assert.deepEqual(feed.children, [lastRender], 'teardown never revives the disclosure of an already replaced page');
});

test('opening unreads and the jump bar follow this scroller, including composer resizes and teardown', t => {
  const { doc } = buildApp();
  const feed = region(doc, 'message-list');
  const jump = el(doc, 'button', { id: 'jump-to-bottom' });
  const area = region(doc, 'message-area', [feed, jump]);
  area.clientHeight = 600;
  feed.offsetTop = 30;
  feed.offsetHeight = 500;
  area.style.setProperty('--hb-below-list', '1rem');
  jump.style.setProperty('--hb-below-list', '2rem', 'important');
  const setJumpStyle = jump.style.setProperty.bind(jump.style);
  const offsets = [];
  jump.style.setProperty = (key, value, priority) => {
    if (key === '--hb-below-list') offsets.push(value);
    setJumpStyle(key, value, priority);
  };
  doc.body.appendChild(area);
  const observers = [];
  globalThis.ResizeObserver = class {
    constructor(cb) { this.resize = cb; this.targets = new Set(); observers.push(this); }
    observe(node) { this.targets.add(node); }
    disconnect() { this.targets.clear(); }
  };
  t.after(() => { delete globalThis.ResizeObserver; });
  const before = snapshot(doc.body);
  const layout = new HabitatLayout();
  layout.start();
  const banner = doc.querySelector('[data-habitat-unread]');
  assert.equal(banner.nextSibling, feed);
  assert.equal(banner.children[0].hasAttribute('data-habitat-unread-bar'), true);
  assert.match(HabitatLayout.CSS, /\[data-habitat-unread\] \{[^}]*position: relative;[^}]*flex: none; height: 0;/);
  assert.match(HabitatLayout.CSS, /\[data-habitat-unread-bar\] \{\s*position: absolute; inset-block-start: 0;/);
  const observer = observers.find(o => o.targets.has(feed));
  assert.equal(jump.style.getPropertyValue('--hb-below-list'), '70px');
  observer.resize();
  feed.offsetHeight = 410;
  observer.resize();
  assert.equal(jump.style.getPropertyValue('--hb-below-list'), '160px');
  observer.resize();
  assert.deepEqual(offsets, ['70px', '160px']);
  assert.equal(area.style.getPropertyValue('--hb-below-list'), '1rem');
  assert.equal(jump.getAttribute('data-habitat-present'), 'Jump to present');
  feed.setAttribute('data-opening-unread', '4');
  // History that fits on screen has been seen whole and shows no bar.
  Object.assign(feed, { scrollHeight: 300, clientHeight: 300, scrollTop: 0 });
  feed.setAttribute('data-history', 'ready');
  FakeMutationObserver.notify(feed);
  assert.ok(banner.hidden);
  Object.assign(feed, { scrollHeight: 900, clientHeight: 300, scrollTop: 0 });
  for (const state of ['pending', 'failed', 'empty', 'ready', 'start']) {
    feed.setAttribute('data-history', state);
    FakeMutationObserver.notify(feed);
    assert.equal(banner.hidden, !['ready', 'start'].includes(state));
  }
  assert.equal(banner.querySelector('span').textContent, '4 new messages');
  Object.assign(window.app, { _openingView: Symbol(), _noMoreFuture: false });
  Object.assign(feed, { scrollHeight: 900, clientHeight: 300, scrollTop: 600 });
  feed.fire('scroll');
  assert.equal(feed.getAttribute('data-opening-unread'), '4', 'initial positioning');
  // A member can explicitly mark even a one-screen conversation for later.
  const marks = { room: { first: 73, count: 4 } };
  const sent = [];
  Object.assign(window.app, { currentChannel: 'room', unreadCounts: { room: 4 }, _manualUnreadPositions: () => marks,
    _setManualUnread: code => { delete marks[code]; }, _updateBadge() {},
    channels: [{ code: 'room', latestMessageId: 80 }], socket: { emit: (...args) => sent.push(args) } });
  Object.assign(feed, { scrollHeight: 300, clientHeight: 300, scrollTop: 0 });
  FakeMutationObserver.notify(feed);
  assert.equal(banner.hidden, false);
  // The button dismisses this channel's bar and never marks other conversations read.
  let reads = 0;
  window.app._markAllRead = () => reads++;
  const markRead = banner.querySelector('button');
  assert.equal(doc.getElementById(markRead.getAttribute('aria-describedby')), banner.querySelector('span'));
  markRead.focus();
  markRead.fire('click');
  assert.equal(reads, 0);
  assert.deepEqual(marks, {});
  assert.equal(window.app.unreadCounts.room, 0);
  assert.deepEqual(sent, [['mark-read', { code: 'room', messageId: 80 }]], 'dismissing a reminder acknowledges later arrivals');
  Object.assign(feed, { scrollHeight: 900, clientHeight: 300, scrollTop: 600 });
  assert.equal(feed.getAttribute('data-opening-unread'), null);
  FakeMutationObserver.notify(feed);
  assert.ok(banner.hidden);
  assert.equal(doc.activeElement, feed);
  feed.setAttribute('data-opening-unread', '4');
  FakeMutationObserver.notify(feed);
  assert.equal(banner.hidden, false);
  feed.setAttribute('class', 'forum-gallery');
  FakeMutationObserver.notify(feed);
  assert.ok(banner.hidden);
  feed.removeAttribute('class');
  FakeMutationObserver.notify(feed);
  feed.fire('wheel');
  feed.fire('scroll');
  assert.equal(feed.getAttribute('data-opening-unread'), '4', 'the latest page is still missing');
  window.app._noMoreFuture = true;
  feed.fire('scroll');
  assert.equal(feed.getAttribute('data-opening-unread'), null);
  FakeMutationObserver.notify(feed);
  assert.ok(banner.hidden);
  feed.removeAttribute('data-history');
  layout.stop();
  assert.equal(observer.targets.size, 0);
  assert.equal(jump.style.getPropertyValue('--hb-below-list'), '2rem');
  assert.equal(jump.style.getPropertyPriority('--hb-below-list'), 'important');
  assert.equal(snapshot(doc.body), before);
});

test('the layout keeps to public regions and named buttons, and ships no remote resources', () => {
  assert.doesNotMatch(source, /https?:\/\/(?!www\.w3\.org\/2000\/svg)/i);
  // These exceptions mirror forced display in the upstream mobile toolbar
  // or replace a control that remains reachable from our own trigger.
  const forced = HabitatLayout.CSS.match(/[^{}]*\{[^}]*!important[^}]*\}/g) || [];
  assert.equal(forced.length, 8);
  assert.match(forced[0], /\[data-habitat-in-voice\] \[data-habitat-tools\] > :is\(#voice-mute-btn, #voice-deafen-btn\)/);
  // Haven writes the size of its camera and stream panels, and whether they
  // and the voice roster show at all, straight onto the elements; the call
  // stage has to outrank that, and the fixed height of a popped-out tile.
  assert.match(forced[1], /\[data-habitat-call-stage\] > :is\(\[data-habitat-stage\], #webcam-container, #screen-share-container\)\s*\{\s*display: contents !important/);
  assert.match(forced[2], /\[data-habitat-call-stage\] :is\(\.webcam-popped-out, \.stream-popped-out\)\s*\{\s*height: auto !important/);
  assert.match(forced[3], /\[data-habitat-call-stage\] :is\(\.webcam-tile, \.screen-share-tile\)\s*\{\s*max-width: none !important/);
  assert.match(forced[4], /\[data-habitat-call-stage\] :is\(\.webcam-tile, \.screen-share-tile\) > video\s*\{[^}]*max-height: none !important/);
  assert.match(forced[5], /#mobile-users-btn\[data-habitat-replaced\]/);
  assert.match(forced[6], /#header-actions-box\[style\*="display: flex"\]/);
  assert.match(forced[7], /#copy-code-btn\[style\*="inline-flex"\]/);
  for (const name of ['navigation-sidebar', 'account', 'sidebar-footer', 'sidebar-actions', 'channels',
    'join-channel', 'create-channel', 'voice-controls', 'voice-settings', 'context-sidebar']) {
    assert.match(source, new RegExp(`_region\\('${name}'\\)`), `${name} is looked up as a public region`);
  }
});

for (const [shape, options] of [
  ['desktop', { desktop: true }], ['tablet', { desktop: false }], ['phone', { desktop: false, phone: true }]
]) {
  test(`the ${shape} server list menu dispatches the original actions and restores the rail`, () => {
    const { doc, rail } = buildApp(options);
    const rows = ['add-server-btn', 'manage-servers-btn', 'sync-servers-btn'].map(id => doc.getElementById(id));
    const clicked = [];
    rows.forEach(row => row.addEventListener('click', () => clicked.push(row.id)));
    rows[1].setAttribute('data-habitat-label', 'Prior label');
    const before = snapshot(doc.body);
    const layout = new HabitatLayout();
    layout.start();
    const trigger = doc.querySelector('[data-habitat-servers-button]');
    const menu = doc.getElementById(trigger.getAttribute('aria-controls'));
    assert.equal(trigger.parentNode, rail);
    assert.equal(trigger.parentNode.children.at(-1), trigger);
    assert.deepEqual(menu.children, rows);
    for (const row of rows) {
      trigger.click();
      assert.equal(doc.activeElement, rows[0]);
      row.click();
      menu.fire('click', { target: row });
      assert.ok(menu.hidden);
      assert.equal(doc.activeElement, trigger);
    }
    assert.deepEqual(clicked, rows.map(row => row.id));
    for (const [type, event] of [['keydown', { key: 'Escape' }], ['pointerdown', { target: doc.body }]]) {
      trigger.click();
      assert.equal(trigger.getAttribute('aria-expanded'), 'true');
      doc.fire(type, event);
      assert.equal(trigger.getAttribute('aria-expanded'), 'false');
      assert.equal(doc.activeElement, trigger);
    }
    layout._disengage();
    assert.deepEqual(rail.children.slice(-3), rows);
    assert.equal(snapshot(doc.body), before);
    layout.stop();
  });
}

test('the account identity and server header open distinct actions and respect server permissions', () => {
  const { doc, header, account, create } = buildApp();
  const before = snapshot(doc.body);
  const avatar = doc.getElementById('user-bar-avatar');
  let profileOpens = 0;
  avatar.addEventListener('click', () => profileOpens++);
  doc.getElementById('rename-btn').addEventListener('click', () => profileOpens++);
  const layout = new HabitatLayout();
  layout.start();
  const accountMenu = doc.getElementById(avatar.getAttribute('aria-controls'));
  const portrait = account.querySelector('[data-habitat-account-portrait]');
  assert.deepEqual(portrait.children, [avatar, doc.getElementById('user-status-btn')], 'both controls share the face box');
  account.querySelector('.user-names').fire('click', { target: doc.getElementById('current-user') });
  assert.equal(avatar.getAttribute('aria-expanded'), 'true');
  assert.equal(profileOpens, 0);
  assert.deepEqual(accountMenu.children.map(el => el.getAttribute('data-habitat-label')), ['Edit profile', 'Logout']);
  doc.fire('keydown', { key: 'Escape' });
  assert.ok(accountMenu.hidden);
  assert.equal(doc.activeElement, avatar);
  avatar.click();
  accountMenu.children[0].click();
  accountMenu.fire('click', { target: accountMenu.children[0] });
  assert.equal(profileOpens, 1);
  assert.ok(accountMenu.hidden);
  const button = header.querySelector('[data-habitat-menu-button]');
  assert.equal(button.tagName, 'button');
  const menu = doc.getElementById(button.getAttribute('aria-controls'));
  const visible = label => !menu.querySelector('[aria-label="' + label + '"]').hidden;
  create.style.display = 'none';
  button.click();
  assert.ok(visible('Notification settings'));
  for (const label of ['Server settings', 'Create channel', 'Roles & permissions']) assert.equal(visible(label), false);
  assert.equal(menu.querySelector('#rename-btn, #logout-btn, #open-settings-btn, #status-bar-toggle'), null);
  create.style.display = 'block';
  window.app._hasAnyAdminSettingsAccess = () => true;
  window.app._hasPerm = perm => perm === 'manage_roles';
  button.click();
  button.click();
  for (const label of ['Server settings', 'Create channel', 'Roles & permissions']) assert.equal(visible(label), true);
  layout.stop();
  assert.equal(snapshot(doc.body), before);
  avatar.click();
  assert.equal(profileOpens, 2, 'the avatar resumes its native profile action');
});

test('the channel context menu keeps native actions, invite permissions and keyboard anchors', async () => {
  const { doc } = buildApp();
  const html = fs.readFileSync(path.join(ROOT, 'public/app.html'), 'utf8');
  const markup = html.match(/<div id="channel-ctx-menu"[\s\S]*?\n  <\/div>/)[0];
  const build = node => el(doc, node.tag, node.attrs, node.children.filter(child => child.tag).map(build));
  const menu = build(require('./fakeDom').parseHtml(markup)[0]);
  const dmMute = el(doc, 'button', { 'data-action': 'dm-mute', 'aria-checked': 'true' });
  const dmMenu = el(doc, 'div', { id: 'dm-ctx-menu' }, [dmMute]);
  doc.body.appendChild(dmMenu);
  doc.body.appendChild(menu);
  const list = doc.getElementById('channel-list');
  const row = el(doc, 'div', { class: 'channel-item', 'data-code': 'lobby' });
  const dots = el(doc, 'button', { class: 'channel-more-btn' });
  list.appendChild(row);
  row.appendChild(dots);
  const app = window.app, calls = [];
  const ch = { id: 1, code: 'lobby' };
  Object.assign(app, { channels: [ch], user: { id: 3 }, _ctxMenuChannel: ch.code,
    _openChannelCtxMenu(code, opener, point) { calls.push([code, opener, point.clientX, point.clientY]); },
    _closeChannelCtxMenu() { calls.push('close'); } });
  const members = menu.querySelector('[data-action="add-members"]');
  members.setAttribute('data-can-invite', 'true');
  const before = snapshot(menu);
  const layout = new HabitatLayout();
  layout.start();
  const mouse = { button: 2, target: dots, clientX: 80, clientY: 213 };
  assert.ok(list.fire('contextmenu', mouse).stopped);
  assert.ok(list.fire('contextmenu', { ...mouse, target: row, ctrlKey: true, button: 0 }).stopped);
  assert.equal(list.fire('contextmenu', { target: row, button: 0 }).stopped, false, 'the row handles the menu key');
  assert.deepEqual(calls.splice(0), [[ch.code, dots, 80, 213], [ch.code, row, 80, 213]]);
  const prepare = () => menu.fire('habitat:context-menu');
  const order = () => menu.children.filter(node => node.dataset.action).map(node => node.dataset.action);
  const invite = () => members.querySelector('[data-i18n="habitat.invite"]');
  prepare();
  assert.equal(invite().textContent, 'Invite people');
  assert.deepEqual(order().slice(0, 6), ['mark-read', 'add-members', 'copy-channel-link', 'mute', 'notifications', 'channel-functions']);
  assert.ok(order().indexOf('join-voice') > order().indexOf('channel-functions'));
  assert.deepEqual(order().slice(-2), ['leave-channel', 'delete']);
  const panel = doc.getElementById('channel-functions-panel');
  assert.ok(panel.querySelector('[data-action="merge-channel"]'));
  const delegated = panel.querySelector('[data-action="webhooks"]');
  const functions = menu.querySelector('[data-action="channel-functions"]');
  functions.style.display = 'none';
  prepare();
  assert.equal(delegated.parentElement, menu);
  functions.style.display = '';
  prepare();
  assert.equal(delegated.parentElement, panel);
  const edit = menu.querySelector('[data-action="channel-functions"]');
  assert.equal(edit.querySelector('[data-i18n="habitat.editChannel"]').textContent, 'Edit Channel');
  assert.equal(edit.getAttribute('aria-haspopup'), 'dialog');
  assert.equal(edit.getAttribute('aria-controls'), 'habitat-channel-settings');
  members.setAttribute('data-can-invite', 'false');
  prepare();
  assert.equal(invite(), null, 'a public-channel moderator with remove rights sees Manage members');
  assert.equal(members.querySelector('[data-i18n]').hidden, false);
  // Manage members stays with the everyday actions, above the separator and away from Leave and Delete.
  assert.deepEqual(order().slice(0, 6), ['mark-read', 'copy-channel-link', 'mute', 'notifications', 'add-members', 'channel-functions']);
  assert.equal(members.nextElementSibling.tagName.toLowerCase(), 'hr');
  assert.ok(order().indexOf('add-members') < order().indexOf('join-voice'));
  members.setAttribute('data-can-invite', 'true');
  prepare();
  assert.ok(invite());
  menu._anchorEl = dots;
  app._toggleContextSubmenu = (panel, trigger, open) => {
    trigger.setAttribute('aria-expanded', String(open));
    panel.style.display = open ? 'block' : 'none';
  };
  const trigger = menu.querySelector('[data-action="notifications"]');
  trigger.click();
  const choices = trigger.nextElementSibling.children;
  assert.deepEqual(choices.map(item => item.getAttribute('aria-checked')), ['true', 'false']);
  menu.querySelector('[data-action="mute"]').addEventListener('click', () => calls.push(app._ctxMenuChannel));
  choices[1].click();
  assert.deepEqual(calls.splice(0), [ch.code]);
  const dmTrigger = dmMenu.querySelector('[data-action="notifications"]');
  dmTrigger.click();
  const dmChoices = dmTrigger.nextElementSibling.children;
  assert.deepEqual(dmChoices.map(item => item.getAttribute('aria-checked')), ['false', 'true']);
  dmMute.addEventListener('click', () => calls.push('unmute DM'));
  dmChoices[0].click();
  assert.deepEqual(calls.splice(0), ['unmute DM']);
  const form = el(doc, 'div', { class: 'form-group' });
  const hooks = el(doc, 'div', { id: 'webhook-list' });
  const token = el(doc, 'div', { id: 'webhook-token-reveal' });
  const modal = el(doc, 'div', { id: 'webhook-modal' }, [form, hooks, token]);
  doc.body.appendChild(modal);
  const events = new Map(), opened = [];
  app.socket = { on: (name, fn) => events.set(name, fn), off: name => events.delete(name) };
  app._openWebhookModal = code => opened.push(code);
  app.user.isAdmin = true;
  app._ctxMenuChannel = ch.code;
  menu._anchorEl = dots;
  const { _mountUnsavedBar } = (await import('../public/js/modules/app-settings-pages.js')).default;
  app._mountUnsavedBar = _mountUnsavedBar;
  const sent = [];
  app.socket.emit = (...args) => sent.push(args);
  edit.click();
  const dialog = doc.getElementById('habitat-channel-settings');
  const pages = panel.querySelectorAll('section');
  const slider = pages[0].querySelector('input[type="range"]');
  const bar = dialog.querySelector('.admin-save-bar');
  assert.equal(bar.hasAttribute('data-habitat-unsaved'), false);
  slider.value = '2';
  slider.fire('input');
  assert.equal(bar.hasAttribute('data-habitat-unsaved'), true);
  slider.value = '0';
  slider.fire('input');
  assert.equal(bar.hasAttribute('data-habitat-unsaved'), false);
  slider.value = '2';
  slider.fire('input');
  bar.querySelector('.btn-admin-save').click();
  assert.deepEqual(sent, [['set-slow-mode', { code: ch.code, interval: 10 }], ['get-channels']]);
  events.get('channels-list')([{ ...ch, slow_mode_interval: 10 }]);
  assert.equal(bar.hasAttribute('data-habitat-unsaved'), false);
  const draft = pages[0].querySelector('textarea');
  draft.value = 'Draft';
  draft.fire('input');
  assert.equal(draft.parentNode.querySelector('small').textContent, '5 / 256');
  events.get('channel-topic-changed')({ code: ch.code, topic: 'Updated elsewhere' });
  assert.equal(draft.value, 'Draft');
  bar.children[1].click();
  assert.equal(draft.value, 'Updated elsewhere');
  assert.equal(bar.hasAttribute('data-habitat-unsaved'), false);
  assert.ok(dialog.querySelector('nav').querySelector('.hb-channel-delete'));
  assert.ok(pages[1].querySelector('[data-fn="role-gate"]'));
  assert.ok(pages[1].querySelector('.hb-channel-other [data-fn="role-gate"]'), 'Haven\'s access rows sit under Other');
  const tabs = dialog.querySelector('nav').querySelectorAll('button');
  tabs[1].click();
  assert.ok(pages[0].hidden);
  assert.equal(tabs[1].getAttribute('aria-current'), 'page');
  assert.equal(pages[1].hidden, false);
  assert.equal(dialog.dataset.screen, 'page');
  dialog.querySelector('.hb-channel-back').click();
  assert.equal(dialog.dataset.screen, 'list');
  assert.equal(doc.activeElement, tabs[1]);
  events.get('channel-renamed')({ code: ch.code, name: 'Studio' });
  events.get('channel-topic-changed')({ code: ch.code, topic: 'Mixes' });
  assert.equal(dialog.querySelector('h2').textContent, 'Studio');
  assert.equal(pages[0].querySelector('textarea').value, 'Mixes');
  tabs[2].click();
  assert.ok(pages[2].contains(members));
  tabs[3].click();
  assert.deepEqual(opened, [ch.code]);
  assert.ok(pages[3].contains(form) && pages[3].contains(hooks) && pages[3].contains(token));
  events.get('webhooks-list')({ channelCode: ch.code });
  tabs[0].click();
  tabs[3].click();
  assert.deepEqual(opened, [ch.code], 'page navigation keeps a newly created token and the current draft');
  dialog.fire('keydown', { key: 'Escape' });
  assert.equal(doc.getElementById('habitat-channel-settings'), null);
  app.user.isAdmin = false;
  app._hasPerm = () => false;
  app._ctxMenuChannel = ch.code;
  edit.click();
  assert.equal(doc.getElementById('habitat-channel-settings'), null, 'this channel must grant management');
  ch.canManageSettings = true;
  const gated = ['rename-channel', 'webhooks', 'delete', 'add-members', 'copy-channel-link'].map(key => menu.querySelector('[data-action="' + key + '"]'));
  for (const row of gated) row.style.display = 'none';
  edit.click();
  const restricted = doc.getElementById('habitat-channel-settings');
  assert.deepEqual(restricted.querySelector('nav').querySelectorAll('button').map(b => b.children[1].textContent), ['Overview', 'Permissions']);
  assert.equal(restricted.querySelector('textarea, input[type="text"]'), null, 'topic and name keep their separate gates');
  for (const row of gated) row.style.display = '';
  layout._disengage();
  assert.equal(doc.getElementById('habitat-channel-settings'), null);
  assert.deepEqual(modal.children, [form, hooks, token]);
  assert.equal(events.size, 0);
  assert.equal(snapshot(menu), before);
  assert.equal(list.fire('contextmenu', mouse).stopped, false);
  layout.stop();
});

test('server notification settings preserve native device controls and restrict overrides to server channels', t => {
  const { doc } = buildApp();
  const layout = new HabitatLayout();
  const settings = el(doc, 'div', {});
  doc.body.appendChild(settings);
  const mode = el(doc, 'select', { id: 'notif-server-mute-mode' });
  settings.appendChild(mode);
  mode.value = 'mentions';
  const changes = [];
  mode.addEventListener('change', () => changes.push(mode.value));
  for (const id of ['notif-enabled', 'notif-role-mentions-enabled', 'push-notif-enabled', 'push-notif-status']) {
    settings.appendChild(el(doc, id.endsWith('status') ? 'small' : 'input', { id }));
  }
  const dismiss = el(doc, 'button', { id: 'push-error-dismiss-btn' });
  const error = el(doc, 'div', { id: 'push-error-modal' }, [dismiss]);
  doc.body.appendChild(error);
  const original = snapshot(settings);
  window.app.channels = [{ code: 'lobby' }, { code: 'work' }, { code: 'dm', is_dm: true }];
  const saved = new Set(['work']);
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => key === 'haven_muted_channels' ? JSON.stringify([...saved]) : null
  } });
  t.after(() => {
    if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
    else delete globalThis.localStorage;
  });
  const nativeMenu = el(doc, 'div', { id: 'channel-ctx-menu' });
  const mute = el(doc, 'button', { 'data-action': 'mute' });
  nativeMenu.appendChild(mute);
  doc.body.appendChild(nativeMenu);
  mute.addEventListener('click', () => {
    const code = window.app._ctxMenuChannel;
    if (saved.has(code)) saved.delete(code); else saved.add(code);
    window.app._ctxMenuChannel = null;
  });
  layout.start();
  const button = doc.querySelector('[data-habitat-menu-button]');
  button.click();
  doc.querySelector('[aria-label="Notification settings"]').click();
  const dialog = doc.getElementById('habitat-notification-settings');
  const radios = dialog.querySelectorAll('input[type="radio"]');
  assert.deepEqual(radios.map(radio => radio.getAttribute('value')), ['off', 'mentions', 'all']);
  assert.equal(doc.activeElement, radios[1]);
  radios[2].checked = true;
  radios[2].fire('change');
  assert.deepEqual(changes, ['all']);
  mode.value = 'off';
  FakeMutationObserver.notify(doc.getElementById('home-server'));
  assert.deepEqual(radios.map(radio => radio.checked), [true, false, false]);
  assert.deepEqual(changes, ['all'], 'receiving an account update never saves it again');
  assert.ok(dialog.contains(doc.getElementById('push-notif-enabled')));
  assert.ok(dialog.contains(doc.getElementById('push-notif-status')));
  const muteServer = dialog.querySelector('input[role="switch"]');
  muteServer.checked = true;
  muteServer.fire('change');
  assert.equal(mode.value, 'all');
  muteServer.checked = false;
  muteServer.fire('change');
  assert.equal(mode.value, 'off');
  const roles = doc.getElementById('notif-role-mentions-enabled');
  const roleChanges = [];
  roles.addEventListener('change', () => roleChanges.push(roles.checked));
  const suppressRoles = dialog.querySelectorAll('input[role="switch"]')[1];
  suppressRoles.checked = true;
  suppressRoles.fire('change');
  assert.deepEqual(roleChanges, [false]);
  const rows = dialog.querySelector('.hb-notification-overrides');
  const add = dialog.querySelector('select[aria-label="Add channel"]');
  assert.deepEqual(rows.querySelectorAll('span').map(label => label.textContent), ['work']);
  assert.deepEqual(add.options.map(o => o.value), ['', 'lobby']);
  add.value = 'lobby';
  add.fire('change');
  assert.ok(add.disabled);
  const override = rows.querySelector('select');
  assert.equal(doc.activeElement, override);
  override.value = 'default';
  override.fire('change');
  assert.deepEqual([...saved], ['work']);
  assert.equal(add.disabled, false);
  assert.equal(doc.activeElement, add);
  error.style.display = 'flex';
  FakeMutationObserver.notify(error);
  assert.equal(doc.activeElement, dismiss, 'push recovery owns focus above the notification settings');
  assert.equal(snapshot(settings), original);
  error.style.display = 'none';
  window.havenDesktop = { isDesktopApp: true };
  layout._openNotificationSettings(null, button);
  assert.ok(settings.contains(doc.getElementById('push-notif-enabled')), 'desktop keeps its native notification handling');
  layout._disengage();
  assert.equal(doc.getElementById('habitat-notification-settings'), null);
  assert.equal(snapshot(settings), original);
  layout.stop();
});

test('channel-specific overrides load on demand, filter members, retry and ignore a late answer after close', () => {
  const { doc } = buildApp();
  const layout = new HabitatLayout();
  const config = el(doc, 'div', { id: 'rac-config-body' });
  const save = el(doc, 'button', { id: 'rac-save-btn' });
  const native = el(doc, 'div', {}, [config, save]);
  const section = el(doc, 'section');
  doc.body.appendChild(native);
  doc.body.appendChild(section);
  const callbacks = [], rendered = [], moves = [], cleanup = [];
  const prior = el(doc, 'p', {});
  config.appendChild(prior);
  window.t = key => key;
  Object.assign(window.app, {
    socket: { timeout(ms) {
      assert.equal(ms, 10000);
      return { emit(event, data, callback) { assert.equal(event, 'get-role-assignment-data'); callbacks.push(callback); } };
    } },
    _renderRacConfig() { rendered.push([this._racSelectedUser, this._racSelectedChannel]); }
  });
  const overrides = layout._mountChannelOverrides(section, { id: 5 }, (node, parent) => layout._move(node, parent, null, moves), cleanup);
  callbacks.shift()(new Error('timeout'));
  const retry = section.querySelector('button'), picker = section.querySelector('select');
  assert.equal(retry.hidden, false);
  retry.click();
  const reply = callbacks.shift();
  const data = {
    users: [{ id: 2, displayName: 'Ada', currentRoles: [{ channel_id: 5, role_id: 4, effectivePerms: ['use_voice'] }] },
      { id: 3, displayName: 'Mert', currentRoles: [] }],
    roles: [{ id: 4, name: 'Moderator', permissions: ['use_voice'] }],
    userChannelMap: { 2: [5], 3: [7] }
  };
  reply(null, data);
  assert.deepEqual(picker.options.map(opt => opt.textContent), ['Ada']);
  picker.value = '2';
  picker.fire('change');
  assert.deepEqual(rendered.at(-1), [2, 5]);
  const editor = save._habitatChannelEditor;
  editor._racPendingChanges['2:5'] = { assignments: { 4: { customPerms: ['use_voice'] } }, removals: [] };
  assert.equal(overrides.dirty(), false, 'opening the role editor seeds its current values');
  editor._racPendingChanges['2:5'].assignments[4].customPerms = [];
  assert.equal(overrides.dirty(), true);
  editor._racPendingChanges['2:5'].assignments[4].customPerms = ['use_voice'];
  assert.equal(overrides.dirty(), false, 'returning to the stored permission clears the difference');
  editor._racPendingChanges['2:5'].removals.push(4);
  assert.equal(overrides.dirty(), true);
  overrides.reset();
  assert.deepEqual(editor._racPendingChanges, {});
  assert.equal(overrides.dirty(), false);
  assert.equal(save.parentNode, section);
  cleanup.forEach(fn => fn());
  layout._restoreMoves(moves);
  reply(null, data);
  assert.deepEqual(picker.options.map(opt => opt.textContent), ['Ada']);
  assert.equal(save.parentNode, native);
  assert.equal(config.parentNode, native);
  assert.equal(config.firstElementChild, prior);
});

test('channel permission buttons compare each permission with its role default and keep locked permissions disabled', () => {
  const { doc } = buildApp();
  const layout = new HabitatLayout();
  const config = el(doc, 'div');
  const grid = el(doc, 'div', { class: 'rac-card-perms', 'data-role': '3' });
  config.appendChild(grid);
  for (const key of ['upload_files', 'manage_roles']) {
    const label = el(doc, 'label');
    label.textContent = key;
    const input = el(doc, 'input', { type: 'checkbox', 'data-perm': key });
    input.checked = key === 'upload_files';
    input.disabled = key === 'manage_roles';
    label.appendChild(input);
    grid.appendChild(label);
  }
  layout._channelPermissionButtons(config, {
    _racData: { roles: [{ id: 3, permissions: ['upload_files'] }] },
    _rolePermissionGroups: () => [{ key: 'talk', perms: ['upload_files'] }, { key: 'server', perms: ['manage_roles'] }]
  });
  const [editable, locked] = grid.querySelectorAll('fieldset');
  const [deny, inherit, allow] = editable.querySelectorAll('button');
  assert.equal(inherit.getAttribute('aria-pressed'), 'true');
  deny.click();
  assert.equal(grid.querySelector('[data-perm="upload_files"]').checked, false);
  assert.equal(deny.getAttribute('aria-pressed'), 'true');
  inherit.click();
  assert.equal(grid.querySelector('[data-perm="upload_files"]').checked, true);
  assert.equal(inherit.getAttribute('aria-pressed'), 'true');
  assert.equal(allow.getAttribute('aria-pressed'), 'false');
  assert.ok(locked.querySelectorAll('button').every(button => button.disabled));
});

test('channel permissions list roles with the member role last and show a role read-only in the viewer language', () => {
  const { doc } = buildApp();
  const layout = new HabitatLayout();
  const config = el(doc, 'div', { id: 'rac-config-body' });
  const save = el(doc, 'button', { id: 'rac-save-btn' });
  doc.body.appendChild(el(doc, 'div', {}, [config, save]));
  const section = el(doc, 'section');
  doc.body.appendChild(section);
  const callbacks = [], moves = [], cleanup = [];
  window.t = key => key === 'habitat.permissionHints.upload_files' ? 'Attach files.' : key;
  Object.assign(window.app, {
    socket: { timeout: () => ({ emit: (event, data, callback) => callbacks.push(callback) }) },
    _renderRacConfig() {},
    _rolePermissionGroups: () => [{ key: 'talk', perms: ['upload_files', 'use_voice'] }],
    _roleDisplayName: role => role.name === 'Member' ? 'Üye' : role.name
  });
  layout._mountChannelOverrides(section, { id: 5 }, (node, parent) => layout._move(node, parent, null, moves), cleanup);
  callbacks.shift()(null, {
    users: [{ id: 2, displayName: 'Ada', currentRoles: [{ channel_id: 5, role_id: 4 }] }],
    roles: [{ id: 3, name: 'Member', scope: 'server', auto_assign: 1, permissions: ['upload_files'] },
      { id: 4, name: 'Moderator', scope: 'channel', permissions: [] }],
    userChannelMap: { 2: [5] }
  });
  const rows = section.querySelectorAll('.hb-channel-row');
  assert.deepEqual(rows.map(row => row.children[1].textContent), ['Moderator', 'Üye', 'Ada']);
  assert.equal(rows[2].getAttribute('aria-current'), 'true');
  rows[1].click();
  const view = section.querySelector('.hb-channel-roleview');
  assert.equal(view.hidden, false);
  assert.equal(config.hidden, true);
  const lines = view.querySelectorAll('.hb-channel-perm');
  assert.equal(lines[0].getAttribute('aria-label'), 'permissions.upload_files: Allow');
  assert.equal(lines[0].querySelector('small').textContent, 'Attach files.');
  assert.equal(lines[1].querySelector('[data-selected="true"]').dataset.state, 'channelDeny');
  assert.equal(view.querySelectorAll('button').length, 0, 'the segment is read-only and nobody holds Member in this channel');
  section.querySelectorAll('.hb-channel-row')[0].click();
  assert.equal(section.querySelectorAll('.hb-channel-row')[0].getAttribute('aria-current'), 'true');
  const holder = view.querySelector('.hb-channel-holders button');
  assert.equal(holder.children[1].textContent, 'Ada');
  holder.click();
  assert.equal(config.hidden, false);
  assert.equal(view.hidden, true);
  cleanup.forEach(fn => fn());
  layout._restoreMoves(moves);
  assert.equal(config.hidden, false);
});

test('topic edits and webhook lists keep the settings channel through a conversation switch', async () => {
  const { _editTopic } = (await import('../public/js/modules/app-channels.js')).default;
  const { _renderWebhookList } = (await import('../public/js/modules/app-channel-organize.js')).default;
  const { doc } = buildApp();
  const modal = el(doc, 'div', { id: 'webhook-modal' });
  doc.body.appendChild(modal);
  modal._channelCode = 'studio';
  const list = el(doc, 'div', { id: 'webhook-list' });
  list.innerHTML = 'studio';
  doc.body.appendChild(list);
  _renderWebhookList([], 'lobby');
  _renderWebhookList([], undefined);
  assert.equal(list.innerHTML, 'studio');
  const previous = global.t;
  global.t = key => key;
  try {
    _renderWebhookList([], 'studio');
    assert.match(list.innerHTML, /no_webhooks/);
    const app = { channels: [{ code: 'studio', topic: 'Old' }], currentChannel: 'lobby',
      _showPromptModal(title, hint, value) {
        assert.equal(value, 'Old');
        this.currentChannel = 'elsewhere';
        return Promise.resolve('New');
      },
      socket: { emit(event, payload) { assert.deepEqual([event, payload], ['set-channel-topic', { code: 'studio', topic: 'New' }]); } } };
    await _editTopic.call(app, 'studio');
  } finally { global.t = previous; }
});

test('channel menu drawings include every native action in both mute states', () => {
  const html = fs.readFileSync(path.join(ROOT, 'public/app.html'), 'utf8');
  const menu = html.match(/<div id="channel-ctx-menu"[\s\S]*?\n  <\/div>/)[0];
  const css = fs.readFileSync(path.join(ROOT, 'themes/habitat-grafit.theme.css'), 'utf8');
  for (const [, action] of menu.matchAll(/<button[^>]*data-action="([^"]+)"/g)) {
    const icon = css.match(new RegExp('#channel-ctx-menu \\[data-action="' + action + '"\\][^{]*\\{ --hb-channel-mark: var\\((--hb-icon-[\\w-]+)\\);'))?.[1];
    assert.ok(icon && css.includes(icon + ': url('), action + ' has a Grafit drawing');
  }
  assert.match(css, /\[data-action="mute"\]\[aria-checked="true"\] \{ --hb-channel-mark: var\(--hb-icon-bell-off\)/);
  assert.match(css, /#channel-ctx-menu > button > :is\(\.ctx-icon, \.haven-glyph\):first-child \{[^}]*mask: var\(--hb-channel-mark\)/);
});

test('channel actions put reading tools first and gate topic editing and rotation', () => {
  const { doc } = buildApp();
  const ids = ['channel-code-display', 'copy-code-btn', 'channel-code-settings-btn', 'pinned-toggle-btn',
    'gallery-toggle-btn', 'threads-toggle-btn', 'move-select-btn'];
  const box = el(doc, 'div', { id: 'header-actions-box' }, ids.map(id => el(doc, 'button', { id })));
  doc.body.appendChild(box);
  const rotateNow = el(doc, 'button', { id: 'code-rotate-now-btn' });
  doc.body.appendChild(rotateNow);
  let edits = 0, rotations = 0;
  rotateNow.addEventListener('click', () => rotations++);
  const channel = { code: 'room' };
  Object.assign(window.app, { channels: [channel], currentChannel: 'room', user: {},
    _editTopic: () => edits++, _hasPerm: () => false });
  const before = snapshot(doc.body);
  const layout = new HabitatLayout();
  layout.start();
  const panel = box.querySelector('[data-habitat-channel-menu]');
  assert.deepEqual(box.querySelector('[data-habitat-reading-tools]').children.map(el => el.id),
    ['threads-toggle-btn', 'pinned-toggle-btn']);
  assert.equal(panel.children[0].id, 'gallery-toggle-btn');
  const group = panel.children.at(-1);
  assert.deepEqual(group.children.map(el => el.id || el.getAttribute('aria-label')),
    ['channel-code-display', 'copy-code-btn', 'Rotate channel code', 'channel-code-settings-btn', 'move-select-btn', 'context_menu.channel.leave']);
  const leave = group.querySelector('[data-habitat-channel-action="leave"]');
  assert.equal(leave.hidden, false);
  const topic = panel.querySelector('[aria-label="Set or edit topic"]');
  const rotate = group.querySelector('[aria-label="Rotate channel code"]');
  assert.ok(topic.hidden && rotate.hidden);
  window.app._hasPerm = perm => perm === 'set_channel_topic';
  panel.parentNode.fire('toggle');
  assert.ok(!topic.hidden && rotate.hidden);
  topic.click();
  rotate.click();
  assert.equal(edits, 1);
  assert.equal(rotations, 0);
  window.app.user.isAdmin = true;
  panel.parentNode.fire('toggle');
  assert.equal(rotate.hidden, false);
  assert.equal(leave.hidden, true);
  rotate.click();
  assert.equal(rotations, 1);
  channel.is_dm = true;
  panel.parentNode.fire('toggle');
  assert.ok(topic.hidden && rotate.hidden);
  layout.stop();
  assert.equal(snapshot(doc.body), before);
});

test('phone channel sheet dispatches everyday actions for the current channel and respects share visibility', () => {
  const { doc, phoneMedia } = buildApp({ desktop: false, phone: true });
  const box = el(doc, 'div', { id: 'header-actions-box' });
  doc.body.appendChild(box);
  const app = window.app;
  const channel = { code: 'room' };
  Object.assign(app, { channels: [channel], currentChannel: 'room', user: {}, unreadCounts: {},
    _canShareChannelLink: () => !channel.is_private });
  const layout = new HabitatLayout();
  layout.start();
  const menu = el(doc, 'div', { id: 'channel-ctx-menu' });
  doc.body.appendChild(menu);
  const calls = [];
  const sheet = box.querySelector('[data-habitat-channel-menu]');
  const actions = sheet.querySelector('[data-habitat-sheet-actions]');
  const buttons = actions.querySelectorAll('button');
  for (const button of buttons) {
    const action = button.getAttribute('data-habitat-sheet-action');
    const native = el(doc, 'button', { 'data-action': action });
    menu.appendChild(native);
    native.addEventListener('click', () => { calls.push([action, app._ctxMenuChannel]); app._ctxMenuChannel = null; });
  }
  assert.equal(buttons[0].disabled, true);
  app.forumUnread = { room: 1 };
  sheet.parentNode.fire('toggle');
  assert.equal(buttons[0].disabled, false);
  for (const button of buttons) button.click();
  assert.deepEqual(calls, ['mark-read', 'mute', 'copy-channel-link'].map(action => [action, 'room']));
  const dialog = doc.getElementById('habitat-notification-settings');
  assert.equal(dialog.querySelector('p').textContent, 'room');
  assert.ok(window.fire('keydown', { key: 'Escape' }).defaultPrevented);
  assert.equal(doc.getElementById('habitat-notification-settings'), null);
  channel.is_private = true;
  sheet.parentNode.fire('toggle');
  assert.ok(buttons[3].hidden);
  channel.is_dm = true;
  sheet.parentNode.fire('toggle');
  assert.ok(actions.hidden);
  phoneMedia.set(false);
  assert.ok(!sheet.contains(actions));
  layout.stop();
});

test('phone channel sheet reads Mute from the saved muted list and labels every everyday action', t => {
  const saved = new Map();
  globalThis.localStorage = { getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) };
  t.after(() => { delete globalThis.localStorage; });
  const { doc } = buildApp({ desktop: false, phone: true });
  const english = require('../public/locales/en.json');
  window.t = key => key.split('.').reduce((value, part) => value?.[part], english) ?? key;
  const box = el(doc, 'div', { id: 'header-actions-box' });
  doc.body.appendChild(box);
  const app = window.app;
  Object.assign(app, { channels: [{ code: 'room' }], currentChannel: 'room', user: {}, unreadCounts: {},
    _canShareChannelLink: () => true });
  const layout = new HabitatLayout();
  layout.start();
  const sheet = box.querySelector('[data-habitat-channel-menu]');
  const buttons = sheet.querySelector('[data-habitat-sheet-actions]').querySelectorAll('button');
  const mute = buttons.find(button => button.getAttribute('data-habitat-sheet-action') === 'mute');
  // Each row carries words and exactly one decorative mark, like the sheet's other rows.
  for (const button of buttons) {
    const label = button.getAttribute('aria-label');
    assert.ok(label && !/^(habitat|channels|context_menu)\./.test(label), button.getAttribute('data-habitat-sheet-action') + ' is labelled');
    assert.equal(button.querySelectorAll('[data-habitat-mark]').length, 1);
    assert.equal(button.querySelector('[data-habitat-mark]').getAttribute('aria-hidden'), 'true');
  }
  assert.equal(mute.getAttribute('aria-label'), 'Mute Channel');
  // With Hide muted on the row is gone from the sidebar; the saved list still knows the channel is muted.
  saved.set('haven_muted_channels', '["room"]');
  sheet.parentNode.fire('toggle');
  assert.equal(mute.getAttribute('aria-label'), 'Unmute Channel');
  // A stale sidebar mark does not override the saved choice.
  saved.set('haven_muted_channels', '[]');
  doc.getElementById('channel-list').appendChild(el(doc, 'div', { 'data-code': 'room', 'data-muted': '' }));
  sheet.parentNode.fire('toggle');
  assert.equal(mute.getAttribute('aria-label'), 'Mute Channel');
  saved.set('haven_muted_channels', 'not json');
  sheet.parentNode.fire('toggle');
  assert.equal(mute.getAttribute('aria-label'), 'Mute Channel');
  layout.stop();
});

test('the sheet draws everyday actions as labelled rows with one 1.25rem mark', () => {
  const css = fs.readFileSync(path.join(ROOT, 'themes/habitat-grafit.theme.css'), 'utf8');
  const { CSS } = require('../plugins/HabitatLayout.plugin');
  assert.match(CSS, /\[data-habitat-channel-menu\] button::after \{ content: attr\(aria-label\);/);
  assert.match(css, /#habitat-channel-actions-sheet \[data-habitat-sheet-actions\]:not\(\[hidden\]\) \{[^}]*display: grid;/);
  for (const [action, icon] of [['mark-read', 'check'], ['mute', 'bell-off'], ['notifications', 'bell'], ['copy-channel-link', 'link']]) {
    assert.ok(css.includes('[data-habitat-sheet-action="' + action + '"] { --hb-sheet-icon: var(--hb-icon-' + icon + '); }'), action);
  }
  assert.match(css, /#habitat-channel-actions-sheet button:not\(\.channel-topic-toggle\)::before \{[^}]*width: 1\.25rem; height: 1\.25rem;/);
  assert.match(css, /#habitat-channel-actions-sheet button > :is\(\.haven-glyph, \.glyph-icon, \[data-habitat-mark\]\)/);
});

test('home branding replaces the boot initial and restores it after an icon is removed', async () => {
  const { doc } = buildApp();
  const { _applyServerBranding } = (await import('../public/js/modules/app-branding.js')).default;
  const server = doc.getElementById('home-server');
  const text = el(doc, 'span', { class: 'server-icon-text' });
  const image = el(doc, 'img');
  server.appendChild(text);
  server.appendChild(image);
  const { _serverInitials } = (await import('../public/js/modules/app-server-bar.js')).default;
  const app = { serverSettings: {}, _serverInitials };
  _applyServerBranding.call(app);
  assert.equal(text.textContent, 'H');
  app.serverSettings = { server_name: 'Deniz Kulübü', server_icon: '/uploads/server.png' };
  _applyServerBranding.call(app);
  assert.equal(text.style.display, 'none');
  assert.equal(image.src, app.serverSettings.server_icon);
  image.onerror();
  assert.equal(text.style.display, '');
  assert.equal(text.textContent, 'DK');
  delete app.serverSettings.server_icon;
  _applyServerBranding.call(app);
  assert.equal(text.textContent, 'DK');
  assert.equal(text.style.display, '');
  assert.equal(image.style.display, 'none');
});

test('the phone drawer and tablet share the rail and its server actions', () => {
  const { doc, phoneMedia, rail } = buildApp({ desktop: false });
  const plugin = new HabitatLayout();
  plugin.start();
  const button = doc.querySelector('[data-habitat-servers-button]');
  for (const phone of [false, true, false]) {
    phoneMedia.set(phone);
    assert.equal(button.parentNode, rail);
    assert.equal(button.children[0].getAttribute('viewBox'), '0 0 24 24');
    const inbox = doc.querySelector('[data-habitat-inbox]');
    assert.equal(inbox.parentNode, phone ? rail : doc.querySelector('[data-habitat-nav]'));
    if (phone) assert.equal(rail.firstElementChild, inbox);
    assert.ok(button.getAttribute('aria-label'));
  }
  plugin.stop();
});

test('toast clearance follows multiline input, a docked call bar and the keyboard, and restores on stop', t => {
  const { doc, voiceControls, voiceBar } = buildApp({ desktop: false, phone: true });
  const events = new FakeTarget();
  window.addEventListener = events.addEventListener.bind(events);
  window.removeEventListener = events.removeEventListener.bind(events);
  const composer = region(doc, 'composer');
  const reply = el(doc, 'div', { id: 'reply-bar' });
  let replyBox = { top: 0, height: 0 };
  reply.getBoundingClientRect = () => replyBox;
  const area = region(doc, 'message-area', [reply, composer]);
  area.getBoundingClientRect = () => ({ left: 312, width: 872 });
  const workspace = region(doc, 'workspace', [el(doc, 'div', { id: 'voice-active-indicator' }), area]);
  const toast = el(doc, 'div', { id: 'toast-container' });
  doc.body.appendChild(workspace);
  doc.body.appendChild(toast);
  const property = '--hb-toast-clearance';
  toast.style.setProperty(property, '1rem');
  workspace.getBoundingClientRect = () => ({ bottom: 880 });
  let input = { top: 820, height: 60 };
  composer.getBoundingClientRect = () => input;
  let resize;
  const observed = new Set();
  globalThis.ResizeObserver = class {
    constructor(callback) { resize = callback; }
    observe(box) { observed.add(box); }
    disconnect() { observed.clear(); }
  };
  t.after(() => { delete globalThis.ResizeObserver; });
  const plugin = new HabitatLayout();
  plugin.start();
  const pill = doc.querySelector('[data-habitat-phone-call]');
  assert.deepEqual(observed, new Set([workspace, composer, voiceControls, pill]));
  const check = expected => {
    resize();
    assert.equal(toast.style.getPropertyValue(property), expected + 'px');
  };
  check(80);
  assert.equal(toast.style.getPropertyValue('--hb-toast-x'), '748px');
  // Each stage arrangement calls this again. Unchanged values are not rewritten.
  let writes = 0;
  const write = toast.style.setProperty;
  toast.style.setProperty = function (...args) { writes++; return write.apply(this, args); };
  resize();
  resize();
  assert.equal(writes, 0);
  delete toast.style.setProperty;
  replyBox = { top: 784, height: 36, bottom: 820 };
  check(116);
  replyBox = { top: 0, height: 0 };
  input = { top: 610, height: 120 };
  check(290);
  voiceControls.setAttribute('data-habitat-call-bar', '');
  voiceControls.getBoundingClientRect = () => ({ top: 360, height: 44 });
  check(290);
  input = { top: 0, height: 0 };
  voiceControls.getBoundingClientRect = () => ({ top: 812, height: 44 });
  check(88);
  voiceControls.removeAttribute('data-habitat-call-bar');
  check(20);
  window.app.voice = { inVoice: true, currentChannel: 'another-room' };
  FakeMutationObserver.notify(voiceBar);
  pill.getBoundingClientRect = () => ({ height: 48, top: 700 });
  check(200);
  plugin.stop();
  assert.equal(observed.size, 0);
  assert.equal(toast.style.getPropertyValue(property), '1rem');
  assert.equal(toast.style.getPropertyValue('--hb-toast-x'), '');
});

test('desktop toasts rise above the stage dock when the call takes the whole conversation', t => {
  const { doc } = buildApp({ desktop: true });
  const events = new FakeTarget();
  window.addEventListener = events.addEventListener.bind(events);
  window.removeEventListener = events.removeEventListener.bind(events);
  const composer = region(doc, 'composer');
  const area = region(doc, 'message-area', [composer]);
  area.getBoundingClientRect = () => ({ left: 312, width: 872 });
  const workspace = region(doc, 'workspace', [el(doc, 'div', { id: 'voice-active-indicator' }), area]);
  const toast = el(doc, 'div', { id: 'toast-container' });
  doc.body.appendChild(workspace);
  doc.body.appendChild(toast);
  workspace.getBoundingClientRect = () => ({ bottom: 880 });
  let input = { top: 820, height: 60 };
  composer.getBoundingClientRect = () => input;
  let resize;
  const observed = new Set();
  globalThis.ResizeObserver = class {
    constructor(callback) { resize = callback; }
    observe(box) { observed.add(box); }
    disconnect() { observed.clear(); }
  };
  t.after(() => { delete globalThis.ResizeObserver; });
  const plugin = new HabitatLayout();
  plugin.start();
  globalThis.getComputedStyle = () => ({ columnGap: '8px', paddingLeft: '0px', paddingRight: '0px', paddingTop: '0px', paddingBottom: '0px', fontSize: '16px' });
  doc.querySelector('[data-habitat-call-view]').fire('click');
  const dock = doc.querySelector('[data-habitat-stage-controls]');
  assert.ok(dock && observed.has(dock));
  let box = { top: 0, height: 0, bottom: 0 };
  dock.getBoundingClientRect = () => box;
  const check = expected => {
    resize();
    assert.equal(toast.style.getPropertyValue('--hb-toast-clearance'), expected + 'px');
  };
  check(80);
  // A voice room: the composer is hidden and the dock sits at the foot of the stage.
  input = { top: 0, height: 0 };
  box = { top: 800, height: 56, bottom: 856 };
  check(100);
  // Alone in the room, the invite card sits above the dock and the notice rises above the card.
  const alone = doc.querySelector('[data-habitat-alone]');
  alone.getBoundingClientRect = () => ({ top: 696, height: 76, bottom: 772 });
  // The stage's own arrangement decides when the card shows; measure the edge directly here.
  alone.hidden = false;
  plugin._syncToastClearance();
  assert.equal(toast.style.getPropertyValue('--hb-toast-clearance'), '204px');
  alone.hidden = true;
  plugin._syncToastClearance();
  assert.equal(toast.style.getPropertyValue('--hb-toast-clearance'), '100px');
  // The stage is closed: its dock has no box.
  box = { top: 0, height: 0, bottom: 0 };
  check(20);
  // Beside a visible composer the stage sits above the history, so the dock is not in the way.
  input = { top: 820, height: 60 };
  box = { top: 300, height: 56, bottom: 356 };
  check(80);
  plugin.stop();
});

test('a personal profile note reopens for the same account and can be cleared', async t => {
  const { doc } = buildApp();
  const saved = new Map();
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value), removeItem: key => saved.delete(key),
  } });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else delete globalThis.localStorage;
  });
  window.t = key => key === 'mod_cases.add_note' ? 'Add note' : key;
  const prompts = [];
  const long = '<img src=x>' + 'x'.repeat(520);
  let answer = long;
  const details = el(doc, 'div', { class: 'profile-popup-details' });
  const dm = el(doc, 'button', { class: 'profile-dm-btn' });
  const more = el(doc, 'button', { class: 'profile-gear-btn' });
  const row = el(doc, 'div', { class: 'profile-popup-actions' }, [more, dm]);
  const card = el(doc, 'div', {}, [details, row]);
  const layout = new HabitatLayout();
  Object.assign(window.app, { user: { id: 2 }, _closeProfilePopup() {},
    _showPromptModal(label, hint, value, options) {
      assert.match(hint, /this browser only/);
      assert.equal(options.maxLength, 500);
      prompts.push(value); return answer;
    },
  });
  layout._profileActions(card, 5);
  const note = card.querySelector('[data-habitat-profile-action="note"]');
  assert.equal(note.textContent, 'Add note');
  assert.equal(details.querySelector('button'), note);
  assert.deepEqual(row.children, [dm], 'Message keeps the bottom row to itself');
  const quick = card.querySelector('[data-habitat-profile-quick]');
  assert.deepEqual(quick.children, [more], 'More joins the quiet actions');
  assert.equal(quick.nextSibling, row, 'before Message in Tab order without a card body');
  note.click();
  await Promise.resolve();
  assert.equal(saved.get('habitat_profile_note_2_5'), long.slice(0, 500));
  const gear = el(doc, 'button', { class: 'profile-gear-btn' });
  const message = el(doc, 'button', { class: 'profile-dm-btn' });
  const reopenedBody = el(doc, 'div', { class: 'profile-popup-body' }, [
    el(doc, 'div', { class: 'profile-popup-details' }), el(doc, 'div', { class: 'profile-popup-actions' }, [gear, message])]);
  const reopened = el(doc, 'div', { id: 'profile-popup', 'data-habitat-avatar-id': '5' }, [reopenedBody]);
  doc.body.appendChild(reopened);
  saved.set('habitat_profile_note_2_5', long);
  layout.start();
  const section = reopened.querySelector('[data-habitat-profile-note]');
  assert.equal(section.children[0].textContent, 'Note');
  assert.equal(section.children[1].textContent, long.slice(0, 500));
  assert.equal(section.children[1].children.length, 0);
  assert.equal(saved.get('habitat_profile_note_2_5'), long, 'viewing a legacy note preserves the original');
  assert.equal(section.parentNode, reopened.querySelector('.profile-popup-details'));
  assert.equal(section.children[1].getAttribute('title'), 'Edit note');
  assert.equal(gear.parentNode.getAttribute('data-habitat-profile-quick'), '');
  assert.equal(gear.parentNode.nextSibling, reopenedBody, 'the quiet actions sit on the avatar line, above the body');
  layout.stop();
  assert.deepEqual(reopened.querySelector('.profile-popup-actions').children, [gear, message], 'More goes back where Haven put it');
  assert.equal(reopened.querySelector('[data-habitat-profile-quick]'), null);
  assert.equal(reopened.querySelector('[data-habitat-profile-note]'), null);
  assert.equal(reopened.querySelector('[data-habitat-profile-action]'), null);
  window.app.user = { id: 3 };
  answer = null;
  note.click();
  await Promise.resolve();
  window.app.user = { id: 2 };
  answer = '';
  note.click();
  await Promise.resolve();
  assert.deepEqual(prompts, ['', '', long.slice(0, 500)]);
  assert.equal(saved.size, 0);
});

test('composer tools have distinct names and titles during layout ownership and give their labels back', () => {
  const { doc } = buildApp();
  doc.documentElement.lang = 'en';
  const composer = region(doc, 'composer');
  doc.body.appendChild(composer);
  const tools = [['upload-btn', 'Upload File', 'media.upload_file_title', 'Attach a file'],
    ['composer-plus-btn', 'More', 'app.input_bar.plus_btn', 'Add'],
    ['emoji-btn', 'Emoji', 'app.input_bar.emoji_btn', 'Emoji, GIFs and stickers']];
  for (const [id, name, key] of tools) {
    composer.appendChild(el(doc, 'button', { id, title: name, 'aria-label': name,
      'data-i18n-title': key, 'data-i18n-aria-label': key }));
  }
  const before = snapshot(doc.documentElement);
  const layout = new HabitatLayout();
  layout.start();
  for (const [id, , , label] of tools) {
    const button = doc.getElementById(id);
    assert.equal(button.getAttribute('title'), label);
    assert.equal(button.getAttribute('aria-label'), label);
    assert.equal(button.getAttribute('data-i18n-title'), null);
    assert.equal(button.getAttribute('data-i18n-aria-label'), null);
  }
  layout._disengage();
  assert.equal(snapshot(doc.documentElement), before);
  layout._engage();
  doc.documentElement.lang = 'fr';
  window.t = key => ({ 'habitat.attachFile': 'Joindre un fichier', 'habitat.addTool': 'Ajouter',
    'app.input_bar.plus_btn': 'Plus' })[key] || key;
  doc.fire('haven:localechange');
  assert.equal(doc.getElementById('upload-btn').getAttribute('aria-label'), 'Joindre un fichier');
  assert.equal(doc.getElementById('composer-plus-btn').getAttribute('aria-label'), 'Ajouter');
  window.i18n = { applyDOM(root) {
    assert.equal(root, composer);
    for (const button of root.children) {
      button.setAttribute('title', window.t(button.getAttribute('data-i18n-title')));
      button.setAttribute('aria-label', window.t(button.getAttribute('data-i18n-aria-label')));
    }
  } };
  layout.stop();
  assert.equal(doc.getElementById('composer-plus-btn').getAttribute('title'), 'Plus');
});

test('Add lends its native buttons a menu caption and returns inline attributes on close', () => {
  const { doc } = buildApp();
  const composer = region(doc, 'composer');
  doc.body.appendChild(composer);
  composer.appendChild(el(doc, 'button', { id: 'composer-plus-btn', 'aria-label': 'More' }));
  const silent = el(doc, 'button', { id: 'silent-btn', title: 'Send without notifications' });
  const menu = el(doc, 'div', { class: 'composer-overflow' }, [silent]);
  composer.appendChild(menu);
  window.app._focusContextMenu = (menu, opener) => {
    menu.setAttribute('role', 'menu');
    silent.setAttribute('role', 'menuitem');
    silent.setAttribute('tabindex', '-1');
    assert.equal(opener.id, 'composer-plus-btn');
  };
  const layout = new HabitatLayout();
  layout.start();
  const before = snapshot(menu);
  menu.setAttribute('class', 'composer-overflow open');
  composer.fire('habitat:composer-menu', { target: menu });
  assert.equal(silent.getAttribute('aria-label'), 'Silent message');
  assert.equal(silent.getAttribute('title'), null, 'a labelled menu row opens no tooltip');
  assert.equal(silent.getAttribute('aria-describedby'), 'habitat-tool-hint-silent');
  assert.equal(doc.getElementById('habitat-tool-hint-silent').textContent, 'Send without notifications.');
  assert.equal(silent.querySelector('small'), null, 'the explanation stays available without adding a second line');
  menu.setAttribute('class', 'composer-overflow');
  composer.fire('habitat:composer-menu', { target: menu });
  assert.equal(snapshot(menu), before);
  layout.stop();
});

test('slow mode follows the current channel while typing, on a live channel update and on teardown', () => {
  const { doc, api } = buildApp();
  const title = el(doc, 'h3', { id: 'channel-header-name' });
  const typing = el(doc, 'div', { id: 'typing-indicator' });
  doc.body.appendChild(title);
  doc.body.appendChild(region(doc, 'message-list'));
  doc.body.appendChild(typing);
  const channelList = doc.getElementById('channel-list');
  const channel = { code: 'games', slow_mode_interval: 10 };
  window.app.channels = [channel, { code: 'dm', is_dm: true }];
  api.currentChannel = channel.code;
  const layout = new HabitatLayout();
  layout.start();
  const status = typing.nextSibling;
  assert.ok(status.hasAttribute('data-habitat-slowmode'));
  assert.equal(status.hidden, false);
  assert.equal(status.textContent, 'Slow mode is on');
  typing.textContent = 'Ela is typing…';
  doc.documentElement.lang = 'tr';
  doc.fire('haven:localechange');
  assert.equal(status.textContent, 'Yavaş mod açık');
  channel.slow_mode_interval = 0;
  FakeMutationObserver.notify(channelList, [{ target: channelList, addedNodes: [], removedNodes: [] }]);
  assert.equal(status.hidden, true);
  channel.slow_mode_interval = 2;
  FakeMutationObserver.notify(channelList);
  assert.equal(status.hidden, false);
  api.currentChannel = 'dm';
  FakeMutationObserver.notify(title);
  assert.equal(status.hidden, true);
  layout.stop();
  assert.equal(doc.querySelector('[data-habitat-slowmode]'), null);
});

test('slow mode counts down from the member\'s own post or the server\'s refusal, and the draft counts down near its limit', t => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] });
  const { doc, api } = buildApp();
  const typing = el(doc, 'div', { id: 'typing-indicator' });
  const draft = el(doc, 'textarea', { id: 'message-input' });
  draft.maxLength = 100;
  draft.value = '';
  doc.body.appendChild(el(doc, 'h3', { id: 'channel-header-name' }));
  doc.body.appendChild(region(doc, 'message-list'));
  doc.body.appendChild(typing);
  doc.body.appendChild(el(doc, 'div', { id: 'message-input-area' }, [draft]));
  const handlers = {};
  window.app.socket = {
    on: (event, fn) => { handlers[event] = fn; },
    off: (event, fn) => { if (handlers[event] === fn) delete handlers[event]; },
  };
  window.app.user = { id: 7 };
  const channel = { code: 'games', slow_mode_interval: 75 };
  window.app.channels = [channel];
  api.currentChannel = channel.code;
  const layout = new HabitatLayout();
  layout.start();
  const status = typing.nextSibling;
  handlers['new-message']({ channelCode: 'games', message: { user_id: 8 } });
  assert.equal(status.textContent, 'Slow mode is on');
  handlers['new-message']({ channelCode: 'games', message: { user_id: 7 } });
  assert.equal(status.textContent, 'Slow mode · 1:15');
  assert.ok(status.hasAttribute('data-waiting'));
  t.mock.timers.tick(5000);
  assert.equal(status.textContent, 'Slow mode · 1:10');
  t.mock.timers.tick(70000);
  assert.equal(status.textContent, 'Slow mode is on');
  assert.ok(!status.hasAttribute('data-waiting'));
  handlers['error-msg']('Slow mode: wait 9s before sending another message');
  assert.equal(status.textContent, 'Slow mode · 0:09');
  // An admin or a moderator is not held back, so nothing counts down.
  window.app.user.isAdmin = true;
  t.mock.timers.tick(9000);
  handlers['new-message']({ channelCode: 'games', message: { user_id: 7 } });
  assert.equal(status.textContent, 'Slow mode is on');
  const count = doc.querySelector('[data-habitat-char-count]');
  assert.equal(count.parentNode, draft.parentNode);
  assert.equal(count.hidden, true);
  draft.value = 'x'.repeat(95);
  draft.fire('input');
  assert.equal(count.hidden, false);
  assert.equal(count.textContent, '5');
  assert.equal(count.getAttribute('aria-label'), '5 characters left');
  assert.ok(!count.hasAttribute('data-over'));
  draft.value = 'x'.repeat(103);
  draft.fire('input');
  assert.equal(count.textContent, '-3');
  assert.ok(count.hasAttribute('data-over'));
  layout.stop();
  assert.deepEqual(Object.keys(handlers), []);
  assert.equal(doc.querySelector('[data-habitat-char-count]'), null);
});

test('retrying Call on an open card gives the second DM request its full wait', async t => {
  const { doc } = buildApp();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  window.t = key => key;
  const requests = [];
  Object.assign(window.app, {
    user: { id: 2, isAdmin: true }, _showConfirmModal: async () => true,
    socket: { id: 'tab', connected: true, emit: event => requests.push(event) },
  });
  const card = el(doc, 'div', {}, [el(doc, 'div', { class: 'profile-popup-actions' })]);
  doc.body.appendChild(card);
  new HabitatLayout()._profileActions(card, 5);
  const button = card.querySelector('[data-habitat-profile-action="call"]');
  button.isConnected = true;
  const video = card.querySelector('[data-habitat-profile-action="video"]');
  video.isConnected = true;
  assert.equal(video.getAttribute('aria-label'), 'Video call');
  const press = action => action.fire('click', { currentTarget: action });
  press(button);
  await Promise.resolve();
  t.mock.timers.tick(8000);
  press(video);
  await Promise.resolve();
  assert.deepEqual(requests, ['start-dm', 'start-dm']);
  assert.equal(button.getAttribute('data-call-socket'), null);
  t.mock.timers.tick(2000);
  assert.equal(video.getAttribute('data-call-socket'), 'tab');
  t.mock.timers.tick(8000);
  assert.equal(video.getAttribute('data-call-socket'), null);
});

test('a connection reading from a departed call cannot grade the next call', async () => {
  const { voiceBar, call } = buildApp();
  let finish;
  const connection = { connectionState: 'disconnected', getStats: () => new Promise(resolve => { finish = resolve; }) };
  window.app.voice = { inVoice: true, peers: new Map([[1, { connection }]]) };
  const layout = new HabitatLayout();
  layout.start();
  try {
    call(true);
    call(false);
    window.app.voice.peers.clear();
    call(true);
    await new Promise(setImmediate);
    finish(new Map());
    await new Promise(setImmediate);
    assert.equal(voiceBar.getAttribute('data-habitat-signal'), 'good');
  } finally {
    layout.stop();
  }
});

test('connection details refresh measurements and announce a grade only when its translated text changes', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const { doc, call } = buildApp();
  const ping = el(doc, 'span', { id: 'status-ping' });
  doc.body.appendChild(ping);
  window.app.voice = { inVoice: true };
  const layout = new HabitatLayout();
  layout.start();
  try {
    const panel = doc.querySelector('[data-habitat-connection]');
    assert.equal(panel.getAttribute('role'), 'region');
    assert.equal(panel.getAttribute('aria-label'), 'Connection details');
    const grade = panel.querySelector('strong[role="status"]');
    assert.ok(grade && !grade.contains(panel.querySelector('dl')));
    const announcements = [];
    Object.defineProperty(grade, 'textContent', { get() { return announcements.at(-1) || ''; }, set(value) { announcements.push(value); } });
    ping.textContent = '25 ms';
    call(true);
    layout._openConnection(null);
    await new Promise(setImmediate);
    for (const [ms, lang] of [[30, 'en'], [35, 'tr'], [40, 'tr'], [450, 'tr']]) {
      doc.documentElement.lang = lang;
      ping.textContent = ms + ' ms';
      t.mock.timers.tick(4000);
      await new Promise(setImmediate);
      assert.equal(panel.querySelectorAll('dd')[1].textContent, ping.textContent);
    }
    assert.deepEqual(announcements, [HabitatLayout.TEXT.en.good, HabitatLayout.TEXT.tr.good, HabitatLayout.TEXT.tr.poor]);
  } finally {
    layout.stop();
  }
});

test('a roster mutation arranges the stage once; its drawings and speaking state leave the grid alone', () => {
  const { doc, stage, users, person, layout } = buildCall();
  const added = person(8);
  users.appendChild(added);
  let layouts = 0;
  const look = globalThis.getComputedStyle;
  globalThis.getComputedStyle = node => { if (node === stage) layouts++; return look(node); };
  const observer = layout._stageObserver;
  const record = (target, child) => ({ type: 'childList', target, addedNodes: [child], removedNodes: [] });
  observer.callback([record(users, added)]);
  assert.equal(layouts, 1);
  const face = added.querySelector('[data-habitat-call-avatar]');
  assert.ok(face);
  observer.callback([record(added, face), { type: 'attributes', target: added }]);
  const proxy = stage.querySelector('[data-habitat-for]');
  observer.callback([record(proxy, el(doc, 'i'))]);
  assert.equal(layouts, 1);
  layout.stop();
});

test('one sidebar roster change paints once; an unread badge or the resulting face does no painting', () => {
  const { doc } = buildApp();
  const list = doc.getElementById('channel-list');
  const channel = el(doc, 'div', { class: 'channel-item', 'data-code': 'voice' });
  const roster = el(doc, 'div', { class: 'channel-voice-users' });
  list.appendChild(channel);
  list.appendChild(roster);
  window.app._renderChannels = () => {};
  window.app._getUserColor = () => '#abc';
  const layout = new HabitatLayout();
  layout.start();
  const observer = layout._voiceFaces;
  const row = el(doc, 'div', { class: 'channel-voice-user', 'data-user-id': '7', 'data-username': 'A' });
  roster.appendChild(row);
  let scans = 0;
  const query = list.querySelectorAll.bind(list);
  list.querySelectorAll = selector => {
    if (selector === '.channel-voice-user') scans++;
    return query(selector);
  };
  const record = (target, child) => ({ type: 'childList', target, addedNodes: [child], removedNodes: [] });
  observer.callback([record(roster, row)]);
  const face = row.querySelector('[data-habitat-face]');
  assert.ok(face);
  observer.callback([record(row, face), record(channel, el(doc, 'span', { class: 'channel-badge' }))]);
  assert.equal(scans, 1);
  layout.stop();
});

test('a room filed under a category keeps its capacity and member moves outside the voice section', () => {
  // Owners group a text channel with its voice room under one category; the room must not lose its room behaviour there.
  const { doc } = buildApp();
  const list = doc.getElementById('channel-list');
  const app = window.app;
  const filed = { code: 'war-voice', category: 'War Room', voice_user_limit: 5, canMoveVoiceMembers: true };
  const loose = { code: 'lobby', voice_user_limit: 0, canMoveVoiceMembers: true };
  Object.assign(app, { user: { id: 1 }, channels: [filed, loose], voice: { inVoice: false }, voiceCounts: { 'war-voice': 3 }, _getUserColor: () => '#abc' });
  const rows = {};
  app._renderChannels = () => {
    const section = list.querySelector('[data-habitat-voice-section]');
    if (!section) return;
    const rooms = section.querySelector('[data-habitat-rooms]');
    for (const channel of app.channels) {
      const row = el(doc, 'div', { class: 'channel-item', 'data-code': channel.code, 'data-habitat-voice-room': '', 'data-habitat-room-row': '' });
      (channel.category ? list : rooms).insertBefore(row, channel.category ? section : null);
      section.addSidebarActions(row, channel);
      rows[channel.code] = row;
    }
    rooms.syncVoiceMarks();
  };
  const layout = new HabitatLayout();
  layout.start();
  assert.ok(!rows['war-voice'].closest('[data-habitat-rooms]'), 'the filed room stays in its category');
  assert.equal(rows['war-voice'].querySelector('[data-habitat-limit]').textContent, '3/5');
  const guest = el(doc, 'div', { class: 'channel-voice-user', 'data-user-id': '7', 'data-username': 'guest' });
  const people = el(doc, 'div', { class: 'channel-voice-users' }, [guest]);
  list.insertBefore(people, list.querySelector('[data-habitat-voice-section]'));
  people.isConnected = true;
  FakeMutationObserver.notify(list);
  assert.equal(guest.draggable, true, 'a moderator can drag someone out of a filed room');
  assert.ok(guest.hasAttribute('data-habitat-enter'));
  const same = guest.cloneNode();
  same.removeAttribute('data-habitat-enter');
  const watch = el(doc, 'button', { class: 'cvu-live' });
  same.appendChild(watch);
  people.replaceChildren(same, el(doc, 'div', { class: 'channel-voice-user', 'data-user-id': '8', 'data-username': 'second' }));
  app.voice = { inVoice: true, currentChannel: filed.code, webcamUsers: new Set([7]) };
  FakeMutationObserver.notify(list);
  assert.ok(!same.hasAttribute('data-habitat-enter'), 'a roster redraw is not a join');
  assert.equal(watch.getAttribute('data-habitat-live'), 'LIVE');
  assert.ok(same.querySelector('[data-habitat-camera-mark]'));
  same.remove();
  FakeMutationObserver.notify(list);
  assert.equal(same.parentElement, people);
  assert.ok(same.hasAttribute('data-habitat-leave'));
  same.fire('animationend');
  assert.equal(same.parentElement, null);
  layout.stop();
});

test('dragging a participant between filed and unfiled rooms never starts a channel rearrangement', () => {
  const { doc } = buildApp();
  const list = doc.getElementById('channel-list');
  const rooms = el(doc, 'div', { 'data-habitat-rooms': '' });
  const room = (parent, code) => {
    const label = el(doc, 'div', { class: 'channel-item', 'data-code': code, 'data-habitat-room-row': '' });
    const person = el(doc, 'div', { class: 'channel-voice-user', 'data-user-id': '7', 'data-username': 'Ada', draggable: 'true' });
    parent.appendChild(label);
    parent.appendChild(el(doc, 'div', { class: 'channel-voice-users' }, [person]));
    return { label, person };
  };
  const filed = room(list, 'filed');
  list.appendChild(rooms);
  const loose = room(rooms, 'loose');
  const text = el(doc, 'div', { class: 'channel-item', 'data-code': 'text' });
  list.appendChild(text);
  const emits = [];
  window.app.channels = ['filed', 'loose', 'text'].map(code => ({ code, canMoveVoiceMembers: true }));
  window.app.socket = { emit: (...args) => emits.push(args) };
  const rearranged = [];
  for (const type of ['dragstart', 'dragover', 'drop']) list.addEventListener(type, () => rearranged.push(type));
  const layout = new HabitatLayout();
  layout._applied = [];
  layout._wireVoiceMoves(list);
  const drag = (type, target) => list.fire(type, { target, dataTransfer: { setData() {} } });
  for (const [from, to] of [[filed, loose], [loose, filed]]) {
    drag('dragstart', from.person);
    assert.ok(!drag('dragover', from.label).defaultPrevented);
    assert.ok(!drag('dragover', text).defaultPrevented);
    assert.ok(drag('dragover', to.person).defaultPrevented);
    assert.ok(to.label.hasAttribute('data-habitat-drop'));
    drag('drop', to.label);
    assert.ok(!to.label.hasAttribute('data-habitat-drop'));
    assert.deepEqual(emits.at(-1), ['voice-move-member', { from: from.label.dataset.code, userId: 7, to: to.label.dataset.code }]);
  }
  window.app.channels[1].canMoveVoiceMembers = false;
  drag('dragstart', filed.person);
  assert.ok(!drag('dragover', loose.label).defaultPrevented);
  drag('drop', loose.label);
  assert.equal(emits.length, 2);
  assert.deepEqual(rearranged, []);
  for (const type of ['dragstart', 'dragover', 'drop']) drag(type, filed.label);
  assert.deepEqual(rearranged, ['dragstart', 'dragover', 'drop']);
});

test('dedicated rooms show capacity while empty, and camera changes keep the live watch button and face', () => {
  const { doc } = buildApp();
  const list = doc.getElementById('channel-list');
  const localCamera = el(doc, 'button', { id: 'voice-cam-btn' });
  doc.body.appendChild(localCamera);
  const localShare = el(doc, 'button', { id: 'screen-share-btn' });
  doc.body.appendChild(localShare);
  const app = window.app;
  const limited = { code: 'lobby', voice_user_limit: 10 };
  const unlimited = { code: 'quiet', voice_user_limit: 0 };
  const voice = { currentChannel: 'lobby', inVoice: true, webcamUsers: new Set(), isWebcamActive: false };
  Object.assign(app, { user: { id: 1 }, channels: [limited, unlimited], voice, voiceCounts: {}, _getUserColor: () => '#abc' });
  const person = id => el(doc, 'div', { class: 'channel-voice-user', 'data-user-id': String(id), 'data-username': String(id) });
  let rooms;
  const channels = [];
  app._renderChannels = () => {
    const section = list.querySelector('[data-habitat-voice-section]');
    if (!section) return;
    rooms = section.querySelector('[data-habitat-rooms]');
    for (const channel of app.channels) {
      const row = el(doc, 'div', { class: 'channel-item', 'data-code': channel.code, 'data-habitat-voice-room': '' });
      rooms.appendChild(row);
      section.addSidebarActions(row, channel);
      channels.push(row);
    }
    rooms.syncVoiceMarks();
  };
  const layout = new HabitatLayout();
  layout.start();
  assert.equal(doc.querySelector('[data-habitat-no-channels]').getAttribute('role'), null);
  const cap = channels[0].querySelector('[data-habitat-limit]');
  assert.equal(cap.textContent, '0/10');
  assert.equal(channels[0].getAttribute('aria-describedby'), cap.id);
  assert.equal(channels[1].querySelector('[data-habitat-limit]'), null);
  const [self, guest, elsewhere] = [1, 7, 8].map(person);
  const live = el(doc, 'button', { class: 'cvu-live', 'aria-label': 'Watch A' });
  const username = el(doc, '#text');
  username.nodeType = 3;
  username.textContent = 'A participant with a long name';
  guest.appendChild(el(doc, 'span', { class: 'cvu-deafen is-deafened' }));
  guest.appendChild(username);
  guest.appendChild(live);
  const roster = el(doc, 'div', { class: 'channel-voice-users' }, [self, guest]);
  rooms.insertBefore(roster, channels[1]);
  rooms.appendChild(el(doc, 'div', { class: 'channel-voice-users' }, [elsewhere]));
  app.voiceCounts.lobby = 2;
  FakeMutationObserver.notify(list);
  rooms.syncVoiceMarks();
  assert.equal(cap.textContent, '2/10');
  assert.equal(live.getAttribute('data-habitat-live'), 'LIVE');
  assert.equal(live.getAttribute('aria-label'), 'Watch A');
  const name = guest.querySelector('[data-habitat-voice-name]');
  assert.equal(username.parentElement, name, 'the original text can shrink beside the state marks');
  assert.equal(name.nextElementSibling, live);
  const face = guest.querySelector('[data-habitat-face]');
  assert.ok(face);
  assert.ok(guest.querySelector('[data-habitat-speaking]'));
  live.focus();
  voice.webcamUsers = new Set([7, 8]);
  rooms.syncVoiceMarks();
  const camera = guest.querySelector('[data-habitat-camera-mark]');
  assert.equal(camera.getAttribute('aria-label'), 'Camera on');
  assert.equal(elsewhere.querySelector('[data-habitat-camera-mark]'), null);
  voice.isWebcamActive = true;
  FakeMutationObserver.notify(localCamera, [{ type: 'attributes', target: localCamera, addedNodes: [], removedNodes: [] }]);
  assert.ok(self.querySelector('[data-habitat-camera-mark]'));
  assert.equal(guest.querySelector('[data-habitat-camera-mark]'), camera);
  assert.equal(guest.querySelector('[data-habitat-voice-name]'), name);
  assert.equal(guest.querySelector('[data-habitat-face]'), face);
  assert.equal(doc.activeElement, live);
  const notifyShare = () => FakeMutationObserver.notify(localShare, [{ type: 'attributes', target: localShare, addedNodes: [], removedNodes: [] }]);
  voice.isScreenSharing = true;
  notifyShare();
  const ownLive = self.querySelector('[data-habitat-self-live]');
  assert.equal(ownLive.textContent, 'LIVE');
  assert.equal(ownLive.tagName, 'span');
  assert.equal(ownLive.hasAttribute('tabindex'), false);
  assert.equal(elsewhere.querySelector('[data-habitat-self-live]'), null);
  voice.isScreenSharing = false;
  notifyShare();
  assert.equal(self.querySelector('[data-habitat-self-live]'), null);
  voice.inVoice = false;
  rooms.syncVoiceMarks();
  assert.equal(rooms.querySelector('[data-habitat-camera-mark]'), null);
  voice.inVoice = voice.isScreenSharing = true;
  rooms.syncVoiceMarks();
  layout.stop();
  assert.equal(list.querySelector('[data-habitat-limit]'), null);
  assert.equal(list.querySelector('[data-habitat-voice-name]'), null);
  assert.equal(self.querySelector('[data-habitat-self-live]'), null);
  assert.equal(guest.querySelector('[data-habitat-camera-mark]'), null);
  assert.equal(live.hasAttribute('data-habitat-live'), false);
});

function buildDrawerNavigation({ shell = false, enabled = true } = {}) {
  const app = buildApp({ desktop: false, phone: true });
  const { doc, context, rail } = app;
  const workspace = doc.getElementById('app');
  workspace.setAttribute('id', 'app-body');
  workspace.setAttribute('data-haven-region', 'workspace');
  workspace.classList = { contains: name => workspace.matches('.' + name) };
  const main = workspace.querySelector('[data-haven-region="main"]');
  const nav = workspace.querySelector('[data-haven-region="navigation-sidebar"]');
  const hamburger = el(doc, 'button', { id: 'mobile-menu-btn' });
  const members = el(doc, 'button', { 'data-habitat-room-members': '' });
  main.appendChild(hamburger);
  main.appendChild(members);
  const selected = el(doc, 'div', { role: 'listitem', class: 'active', tabindex: '-1' });
  doc.getElementById('channel-list').appendChild(selected);
  const change = side => {
    if (side) workspace.setAttribute('class', side === 'left' ? 'mobile-sidebar-open' : 'mobile-right-open');
    else workspace.removeAttribute('class');
    FakeMutationObserver.notify(workspace);
  };
  hamburger.addEventListener('click', () => change('left'));
  members.addEventListener('click', () => change('right'));
  window.app._closeMobilePanels = () => change(null);
  doc.getElementById('theme-popup').style.display = 'none';
  doc.body.appendChild(el(doc, 'div', { id: 'layout-style-subsection' }));
  for (const [node, width] of [[rail, 72], [nav, 247], [context, 319]]) node.getBoundingClientRect = () => ({ width });
  const events = new FakeTarget();
  window.addEventListener = events.addEventListener.bind(events);
  window.removeEventListener = events.removeEventListener.bind(events);
  window.app._isMobileApp = shell;
  const entries = [{ earlierPage: true }, { original: true }];
  let index = 1;
  window.history = {
    get state() { return entries[index]; },
    pushState(state) { entries.splice(++index, Infinity, state); },
    back() { if (index) { index--; events.fire('popstate', { state: this.state }); } }
  };
  const media = window.matchMedia;
  window.matchMedia = query => query.includes('pointer') ? new FakeMedia(false) : media(query);
  if (!enabled) app.data.set('HabitatLayout/gestures', '0');
  const plugin = new HabitatLayout();
  const before = snapshot(doc.body);
  plugin.start();
  const touch = (type, x, y, time, target = main, count = 1) => {
    const point = { clientX: x, clientY: y };
    return workspace.fire(type, { target, timeStamp: time, cancelable: true,
      touches: Array(count).fill(point), changedTouches: [point] });
  };
  return { ...app, workspace, main, nav, members, events, plugin, before, selected, hamburger, change, touch };
}

test('a phone drag follows the finger on both sides and uses distance or flick speed on release', () => {
  const { doc, workspace, main, nav, context, rail, hamburger, members, selected, touch, change, plugin, before } = buildDrawerNavigation();
  // The offset rides on the moving drawers, never on the workspace whose every row would restyle with it.
  const shown = () => nav.style.getPropertyValue('--hb-drag');
  touch('touchstart', 35, 90, 100);
  assert.ok(touch('touchmove', 85, 92, 400).defaultPrevented);
  assert.equal(shown(), '50px');
  assert.equal(rail.style.getPropertyValue('--hb-drag'), '50px');
  assert.equal(context.style.getPropertyValue('--hb-drag'), '');
  assert.equal(workspace.style.getPropertyValue('--hb-drag'), '');
  assert.equal(workspace.getAttribute('data-habitat-dragging'), 'left');
  assert.equal(Number(nav.style.getPropertyValue('--hb-drag-ratio')), 50 / 319);
  touch('touchend', 85, 92, 600);
  assert.equal(workspace.matches('.mobile-sidebar-open'), false, 'a short slow drag snaps back');
  assert.equal(shown(), '');
  assert.equal(rail.style.getPropertyValue('--hb-drag-ratio'), '');
  touch('touchstart', 40, 90, 1000);
  touch('touchmove', 200, 92, 1500);
  touch('touchend', 205, 92, 1600);
  assert.ok(workspace.matches('.mobile-sidebar-open'));
  assert.equal(doc.activeElement, selected);
  for (const node of [main, context]) assert.ok(node.hasAttribute('inert'));
  for (const node of [nav, rail]) assert.ok(!node.hasAttribute('inert'));
  const overlay = el(doc, 'div', { id: 'mobile-overlay' });
  workspace.appendChild(overlay);
  touch('touchstart', 335, 90, 2000, overlay);
  touch('touchmove', 300, 90, 2050, overlay);
  assert.equal(shown(), '284px');
  assert.equal(Number(overlay.style.getPropertyValue('--hb-drag-ratio')), 284 / 319, 'the scrim fades with the drawer');
  touch('touchend', 295, 90, 2060, overlay);
  assert.ok(!workspace.matches('.mobile-sidebar-open'));
  assert.equal(doc.activeElement, hamburger, 'closing returns focus to the drawer opener');
  overlay.remove();
  touch('touchstart', 280, 90, 3000);
  touch('touchmove', 245, 90, 3040);
  assert.equal(workspace.getAttribute('data-habitat-dragging'), 'right');
  assert.equal(context.style.getPropertyValue('--hb-drag'), '35px');
  assert.equal(nav.style.getPropertyValue('--hb-drag'), '');
  touch('touchend', 238, 90, 3055);
  assert.ok(workspace.matches('.mobile-right-open'));
  for (const node of [main, nav, rail]) assert.ok(node.hasAttribute('inert'));
  assert.ok(!context.hasAttribute('inert'));
  touch('touchstart', 60, 90, 4000, context);
  touch('touchmove', 220, 90, 4500, context);
  touch('touchend', 220, 90, 4600, context);
  assert.ok(!workspace.matches('.mobile-right-open'));
  members.hidden = true;
  touch('touchstart', 280, 90, 5000);
  touch('touchmove', 100, 90, 5300);
  touch('touchend', 100, 90, 5400);
  assert.ok(!workspace.matches('.mobile-right-open'));
  members.hidden = false;
  change(null);
  plugin.stop();
  assert.equal(snapshot(doc.body), before);
});

test('native edges, scroll, text selection and controls keep their touch; the phone switch survives rotation', () => {
  const { doc, workspace, main, data, phoneMedia, touch, plugin, before } = buildDrawerNavigation();
  const marker = 'data-habitat-gestures';
  const input = doc.querySelector('[data-habitat-gesture-setting]');
  const dragging = () => workspace.hasAttribute('data-habitat-dragging');
  assert.ok(input.checked && doc.documentElement.hasAttribute(marker));
  for (const [tag, attrs] of [['pre', {}], ['input', { type: 'range' }], ['video', {}]]) {
    const node = el(doc, tag, attrs);
    main.appendChild(node);
    touch('touchstart', 45, 50, 100, node);
    touch('touchmove', 220, 50, 150, node);
    assert.ok(!dragging(), tag);
    node.remove();
  }
  for (const x of [12, 365]) {
    touch('touchstart', x, 50, 200);
    touch('touchmove', 140, 50, 260);
    assert.ok(!dragging(), 'system edge');
  }
  window.getSelection = () => ({ isCollapsed: false });
  touch('touchstart', 45, 50, 300);
  touch('touchmove', 200, 50, 340);
  assert.ok(!dragging());
  delete window.getSelection;
  main.scrollWidth = 600;
  main.clientWidth = 375;
  globalThis.getComputedStyle = () => ({ overflowX: 'auto' });
  touch('touchstart', 45, 50, 350);
  touch('touchmove', 200, 50, 380);
  assert.ok(!dragging(), 'horizontal scroller');
  main.scrollWidth = 375;
  touch('touchstart', 45, 50, 400);
  assert.equal(touch('touchmove', 60, 70, 440).defaultPrevented, undefined, 'vertical scroll wins');
  touch('touchmove', 240, 70, 500);
  assert.ok(!dragging(), 'a vertical touch cannot later change direction and open a drawer');
  touch('touchstart', 45, 50, 600);
  touch('touchmove', 220, 50, 700);
  assert.ok(dragging());
  input.checked = false;
  input.fire('change');
  assert.ok(!dragging() && !doc.documentElement.hasAttribute(marker));
  assert.equal(data.get('HabitatLayout/gestures'), '0');
  touch('touchstart', 45, 50, 800);
  touch('touchmove', 220, 50, 900);
  assert.ok(!dragging());
  phoneMedia.set(false);
  assert.equal(workspace.listeners.get('touchstart')?.size, 0);
  assert.equal(doc.querySelector('[data-habitat-gesture-setting]'), null);
  assert.ok(!main.hasAttribute('inert'));
  phoneMedia.set(true);
  const restored = doc.querySelector('[data-habitat-gesture-setting]');
  assert.equal(restored.checked, false);
  restored.checked = true;
  restored.fire('change');
  assert.equal(data.get('HabitatLayout/gestures'), '1');
  touch('touchstart', 45, 50, 1000);
  touch('touchmove', 180, 50, 1050);
  assert.ok(dragging());
  plugin.stop();
  assert.ok(!dragging() && !doc.documentElement.hasAttribute(marker));
  assert.equal(workspace.style.getPropertyValue('--hb-drag'), '');
  assert.equal(workspace.style.getPropertyValue('--hb-drag-ratio'), '');
  assert.equal(snapshot(doc.body), before);
});

test('phone Back closes the front surface, opens channels, then traverses the underlying URL', t => {
  const { doc, workspace, plugin, hamburger, events } = buildDrawerNavigation();
  assert.deepEqual(window.history.state, { original: true, habitatPhoneDrawer: true });
  const sheet = el(doc, 'div');
  doc.body.appendChild(sheet);
  plugin._phoneSheet = sheet;
  t.mock.method(sheet, 'dispatchEvent', event => {
    assert.equal(event.key, 'Escape');
    sheet.remove();
    plugin._phoneSheet = null;
  });
  const previous = globalThis.KeyboardEvent;
  globalThis.KeyboardEvent = class { constructor(type, init) { this.type = type; Object.assign(this, init); } };
  t.after(() => { if (previous) globalThis.KeyboardEvent = previous; else delete globalThis.KeyboardEvent; });
  window.history.back();
  assert.ok(!plugin._phoneSheet);
  assert.ok(!workspace.matches('.mobile-sidebar-open'));
  assert.ok(window.history.state.habitatPhoneDrawer);
  window.history.back();
  assert.ok(workspace.matches('.mobile-sidebar-open'));
  assert.ok(window.history.state.habitatPhoneDrawer);
  assert.ok(events.fire('keydown', { key: 'Escape' }).immediate);
  assert.ok(!workspace.matches('.mobile-sidebar-open'), 'Escape closes the drawer without jumping through history');
  hamburger.click();
  window.history.back();
  assert.deepEqual(window.history.state, { earlierPage: true });
  plugin.stop();
});

test('the native phone shell retains its own Back bridge', () => {
  const { plugin, events } = buildDrawerNavigation({ shell: true });
  assert.deepEqual(window.history.state, { original: true });
  assert.equal(events.listeners.get('popstate'), undefined);
  plugin.stop();
});

test('phone Back cancels reauthentication, then closes a thread with its draft through Haven', () => {
  const { doc, plugin } = buildDrawerNavigation();
  const thread = el(doc, 'div', { id: 'thread-panel' });
  const field = el(doc, 'textarea', { id: 'thread-input' });
  field.value = 'unsent';
  thread.appendChild(field);
  doc.body.appendChild(thread);
  const cancel = el(doc, 'button', { class: 'reauth-cancel' });
  const overlay = el(doc, 'div', { class: 'modal-overlay' }, [cancel]);
  doc.body.appendChild(overlay);
  let cancelled = false;
  cancel.addEventListener('click', () => { cancelled = true; overlay.remove(); field.focus(); });
  cancel.focus();
  let draft;
  window.app._closeThread = () => { draft = field.value; thread.remove(); };
  window.history.back();
  assert.ok(cancelled);
  assert.equal(draft, undefined, 'the underlying thread stayed open');
  window.history.back();
  assert.equal(draft, 'unsent');
  assert.ok(window.history.state.habitatPhoneDrawer);
  plugin.stop();
});

test('a preexisting inert panel and a saved drag style survive a phone drag and rotation', () => {
  const app = buildDrawerNavigation();
  const { workspace, context, phoneMedia, plugin, touch } = app;
  phoneMedia.set(false);
  context.setAttribute('inert', 'original');
  const nav = workspace.querySelector('[data-haven-region="navigation-sidebar"]');
  nav.style.setProperty('--hb-drag', '3px', 'important');
  phoneMedia.set(true);
  touch('touchstart', 45, 60, 100);
  touch('touchmove', 100, 60, 130);
  assert.equal(nav.style.getPropertyValue('--hb-drag'), '55px');
  phoneMedia.set(false);
  assert.equal(nav.style.getPropertyValue('--hb-drag'), '3px');
  assert.equal(nav.style.getPropertyPriority('--hb-drag'), 'important');
  assert.equal(context.getAttribute('inert'), 'original');
  plugin.stop();
});

test('open sheets, modals, inert panels and composer controls cannot start or finish a drawer gesture', () => {
  const { doc, workspace, main, nav, touch, plugin } = buildDrawerNavigation();
  const composer = region(doc, 'composer', [el(doc, 'button')]);
  main.appendChild(composer);
  const drag = target => {
    touch('touchstart', 45, 50, 100, target);
    touch('touchmove', 220, 50, 200, target);
    touch('touchend', 220, 50, 250, target);
    assert.ok(!workspace.matches('.mobile-sidebar-open'));
  };
  drag(composer.firstElementChild);
  drag(nav);
  const dialog = el(doc, 'div', { class: 'modal-overlay' });
  doc.body.appendChild(dialog);
  drag(main);
  dialog.style.display = 'none';
  plugin._phoneSheet = el(doc, 'div');
  drag(main);
  plugin._phoneSheet = null;
  touch('touchstart', 45, 50, 500, main);
  touch('touchmove', 220, 50, 600, main);
  assert.ok(workspace.hasAttribute('data-habitat-dragging'));
  dialog.style.display = 'flex';
  touch('touchend', 220, 50, 620, main);
  assert.ok(!workspace.matches('.mobile-sidebar-open'));
  assert.ok(!workspace.hasAttribute('data-habitat-dragging'));
  plugin.stop();
});

test('a drawer swipe owns its compatibility click while a fresh tap or keyboard activation still works', () => {
  const { workspace, rail, touch, change, events, plugin } = buildDrawerNavigation();
  change('left');
  const bubble = rail.querySelector('#home-server');
  touch('touchstart', 65, 100, 100, bubble);
  touch('touchmove', 30, 101, 130, bubble);
  assert.ok(touch('touchend', 26, 101, 150, bubble).defaultPrevented);
  assert.ok(!workspace.matches('.mobile-sidebar-open'), 'the flick closed without switching server');
  assert.ok(!events.fire('click', { target: bubble, detail: 0, timeStamp: 151 }).immediate);
  assert.ok(events.fire('click', { target: bubble, detail: 1, timeStamp: 152 }).immediate);
  events.fire('pointerdown', { target: bubble, timeStamp: 200 });
  assert.ok(!events.fire('click', { target: bubble, detail: 1, timeStamp: 202 }).immediate);
  plugin.stop();
});

// Visual audit 2, S1: at phone width the drawers sat open beside the
// conversation for seconds after a load or a resize. They switched to closed
// in the same style change that gave them their slide, and Chrome holds a
// transition at its start value until it produces a frame.
test('phone drawers take their closed place before they are allowed to slide', () => {
  const { doc } = buildApp({ desktop: false, phone: true });
  const workspace = doc.getElementById('app');
  workspace.setAttribute('data-haven-region', 'workspace');
  const reads = [];
  globalThis.getComputedStyle = node => {
    reads.push([node.getAttribute('data-haven-region'), doc.documentElement.getAttribute('data-habitat-layout'),
      workspace.hasAttribute('data-habitat-drawer-motion')]);
    return { translate: 'none' };
  };
  const plugin = new HabitatLayout();
  plugin.start();
  const settled = reads.filter(([name]) => ['server-rail', 'navigation-sidebar', 'context-sidebar'].includes(name));
  assert.deepEqual(settled.map(([name]) => name), ['server-rail', 'navigation-sidebar', 'context-sidebar']);
  assert.ok(settled.every(([, layout, motion]) => layout === 'compact' && motion === false),
    'the closed place is resolved under the compact layout, before motion is on');
  assert.equal(workspace.getAttribute('data-habitat-drawer-motion'), '');
  plugin.stop();
  assert.equal(workspace.hasAttribute('data-habitat-drawer-motion'), false);

  const css = HabitatLayout.CSS;
  const slide = css.match(/[^{}]*\{\s*transition: translate var\(--hb-base\) var\(--hb-ease\);\s*\}/g) || [];
  assert.equal(slide.length, 1);
  assert.match(slide[0], /#app-body\[data-habitat-drawer-motion\] :is\(\[data-haven-region="server-rail"\]/);
  assert.match(css, /#app-body :is\(\[data-haven-region="server-rail"\], \[data-haven-region="navigation-sidebar"\], \[data-haven-region="context-sidebar"\]\) \{\s*transform: none;\s*\}/);
});

test('the desktop shape does not mark the drawers for motion', () => {
  const { doc } = buildApp({ desktop: true });
  const workspace = doc.getElementById('app');
  workspace.setAttribute('data-haven-region', 'workspace');
  const plugin = new HabitatLayout();
  plugin.start();
  assert.equal(workspace.hasAttribute('data-habitat-drawer-motion'), false);
  plugin.stop();
});

test('phone surfaces track the keyboard and release viewport listeners and properties on stop', () => {
  const { doc } = buildApp({ desktop: false, phone: true });
  const viewport = Object.assign(new FakeTarget(), { scale: 1, height: 900, offsetTop: 0 });
  window.visualViewport = viewport;
  const style = doc.documentElement.style;
  style.setProperty('--hb-phone-visible-height', '75vh');
  const plugin = new HabitatLayout();
  plugin.start();
  viewport.height = 410;
  viewport.fire('resize');
  assert.equal(style.getPropertyValue('--hb-phone-visible-height'), '410px');
  assert.equal(style.getPropertyValue('--hb-phone-covered-bottom'), '490px');
  viewport.offsetTop = 24;
  viewport.fire('scroll');
  assert.equal(style.getPropertyValue('--hb-phone-covered-bottom'), '466px');
  plugin.stop();
  assert.equal(viewport.listenerCount(), 0);
  assert.equal(style.getPropertyValue('--hb-phone-visible-height'), '75vh');
  assert.equal(style.getPropertyValue('--hb-phone-covered-bottom'), '');
});

test('opening and closing a desktop voice room stage leaves Members in place', () => {
  const changes = [];
  const { doc, layout } = buildCall({ open: false, prepare({ context }) {
    context.setAttribute('id', 'right-sidebar');
    Object.assign(window.app, {
      currentChannel: 'room', voice: { inVoice: true, currentChannel: 'room' },
      _isVoiceOnlyChannel: () => true, _applySidebarCollapsed(value) { changes.push(value); }
    });
  } });
  const stage = doc.querySelector('[data-habitat-call-view]');
  assert.equal(stage.getAttribute('aria-pressed'), 'true');
  stage.click();
  assert.equal(stage.getAttribute('aria-pressed'), 'false');
  stage.click();
  layout.stop();
  assert.deepEqual(changes, []);
});

test('a room stage that closes the Members drawer focuses the call button once the header is usable', async () => {
  let workspace;
  const { doc, layout } = buildCall({ desktop: false, open: false, prepare({ doc }) {
    workspace = doc.getElementById('app');
    workspace.setAttribute('id', 'app-body');
    workspace.setAttribute('class', 'mobile-right-open');
    workspace.classList = { contains: name => (workspace.getAttribute('class') || '').split(' ').includes(name) };
    window.app._closeMobilePanels = () => {
      workspace.removeAttribute('class');
      // As in a browser, the drawer observer runs in a microtask after the close.
      queueMicrotask(() => FakeMutationObserver.notify(workspace));
    };
    Object.assign(window.app, { currentChannel: 'room', voice: { inVoice: false, currentChannel: null }, _isVoiceOnlyChannel: () => true });
  } });
  const button = doc.querySelector('[data-habitat-call-view]');
  const focus = button.focus;
  // A control inside an inert header cannot take focus.
  button.focus = function (...args) { if (!this.closest('[inert]')) return focus.apply(this, args); };
  const header = button.parentNode;
  header.setAttribute('inert', '');
  const release = new FakeMutationObserver(() => header.removeAttribute('inert'));
  release.observe(workspace);
  Object.assign(window.app.voice, { inVoice: true, currentChannel: 'room' });
  layout._syncStage();
  assert.equal(workspace.getAttribute('class'), null, 'the stage closed the drawer');
  assert.notEqual(doc.activeElement, button, 'focus waits while the header is inert');
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(doc.activeElement, button);
  release.disconnect();
  layout.stop();
});
