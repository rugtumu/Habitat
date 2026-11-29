'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { makeDocument } = require('./fakeDom');
const { CSS: layout } = require('../plugins/HabitatLayout.plugin');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('Grafit shares the focus, disabled, pending and invalid states across surfaces', () => {
  const theme = read('themes/habitat-grafit.theme.css');
  const forms = read('public/css/style-forms.css');
  assert.match(theme, /html\[data-haven-theme-api="1"\] :focus-visible[^{]*\{\s*outline: \.125rem solid var\(--accent\) !important;\s*outline-offset: \.125rem/);
  const inset = theme.match(/html\[data-haven-theme-api="1"\] :is\((#quick-switcher-input,[^{]+)\):focus-visible \{([^}]+)\}/);
  assert.ok(inset, 'clipped fields have a focused inset rule');
  for (const selector of ['#thread-input', '#search-input', '#user-search', '#settings-search', '#gif-search-input', '.emoji-search-input',
    '.reaction-full-search-input', '#theme-search', '.modal', '[role="dialog"]', 'textarea']) assert.ok(inset[1].includes(selector), selector);
  assert.doesNotMatch(inset[1], /select|#sfp-date-input|type="(?:date|number|checkbox|radio)"/);
  const controls = theme.match(/html\[data-haven-theme-api="1"\] :is\(#sfp-date-input, ([^{]+)\{([^}]+)\}/);
  assert.ok(controls);
  for (const selector of ['.modal', '[role="dialog"]', 'dialog', 'select', 'input', '[role="checkbox"]', '[role="switch"]',
    '.plugin-toggle-slider', '.forum-state-switch']) assert.ok(controls[1].includes(selector), selector);
  assert.match(controls[2], /outline-offset: -\.125rem !important;/);
  assert.doesNotMatch(controls[2], /outline:/, 'the full shared accent outline supplies the ring');
  assert.match(inset[2], /outline: \.125rem solid var\(--hb-field-focus\) !important;/);
  assert.match(inset[2], /outline-offset: -\.125rem !important;/);
  assert.doesNotMatch(theme, /\[data-haven-region="composer"\]:focus-within\s*\{/);
  assert.match(theme, /\[data-haven-region="composer"\] > textarea:focus-visible \{ outline-color: transparent !important/);
  for (const css of [theme, layout]) assert.doesNotMatch(css, /\boutline:\s*(?:0|none)\s*(?:!important\s*)?[;}]/);
  assert.match(theme, /:is\(:disabled, \[aria-disabled="true"\], \.disabled\) \{\s*opacity: var\(--hb-disabled-opacity\) !important;\s*cursor: default/);
  assert.match(theme, /\[aria-invalid="true"\] \{\s*border-color: var\(--hb-invalid-ring\)/);
  assert.match(theme, /\.field-error \{[^}]+color: var\(--danger\)/);
  assert.match(forms, /button\[aria-busy="true"\][^{]+::after \{\s*content: "…";\s*position: absolute/);
});

test('gallery, settings and conversation controls retain a visible focus ring and touch target', () => {
  const css = read('themes/habitat-grafit.theme.css');
  assert.match(css, /#theme-selector \.tp-card:focus-visible \{ outline-color: var\(--tp-page-accent\) !important/);
  assert.match(css, /#section-members [^{]*button:focus-visible \{ outline-offset: -\.125rem !important/);
  assert.match(css, /\[data-habitat-unread\] button:focus-visible \{\s*background: var\(--bg-secondary\)/);
  assert.match(css, /html\.reduce-motion #toast-container \.toast \{ animation: none; \}/);
  assert.match(css, /#theme-selector \.plugin-toggle-slider::before \{ transition: none; \}/);
  const coarse = [...css.matchAll(/@media \(pointer: coarse\) \{([\s\S]*?)\n\}/g)].map(match => match[1]);
  for (const selector of ['.tp-publish-row', '#theme-popup-close', '.plugin-toggle', '[data-habitat-quick-react] button',
    '#channel-ctx-menu :is(.channel-ctx-item, .cfn-row)', '#hidden-channels-modal .modal button', '[data-habitat-dm-close]', '[data-habitat-unread] button']) {
    assert.ok(coarse.some(block => block.split('}').some(rule => rule.includes(selector) &&
      rule.includes('min-height: 2.75rem') && rule.includes('min-width: 2.75rem'))), selector);
  }
});

test('a refused profile name describes its field until edited and preserves its existing hint and toast', async () => {
  const doc = makeDocument();
  const field = doc.createElement('input'), button = doc.createElement('button');
  field.id = 'rename-input';
  button.id = 'save-rename-btn';
  field.value = '?';
  field.setAttribute('aria-describedby', 'name-hint');
  field.closest = () => null;
  field.after = el => doc.body.appendChild(el);
  doc.body.append(field, button);
  const context = vm.createContext({ document: doc, t: key => key });
  vm.runInContext(read('public/js/form-state.js'), context);
  const app = vm.runInContext(read('public/js/modules/app-people.js').replace('export default {', '({').replace(/};\s*$/, '})'), context);
  let toast;
  app._showToast = message => { toast = message; };
  await app._saveRename();
  assert.equal(field.getAttribute('aria-invalid'), 'true');
  assert.equal(field.getAttribute('aria-describedby'), 'name-hint rename-input-error');
  assert.equal(doc.getElementById('rename-input-error').textContent, toast);
  assert.equal(doc.activeElement, field);
  doc.listeners.input[0]({ target: field });
  assert.equal(field.getAttribute('aria-invalid'), null);
  assert.equal(field.getAttribute('aria-describedby'), 'name-hint');
  assert.equal(doc.getElementById('rename-input-error'), null);
});

// Extend the repository fixture only with the browser operations used by list navigation.
function navigation(platform = 'Win32') {
  const doc = makeDocument();
  const observers = new Map();
  const create = doc.createElement;
  function element(tag) {
    const el = create(tag);
    const simple = el._matches.bind(el);
    el._matches = selector => {
      if (selector.includes(' ')) return false;
      const parts = selector.match(/\[[^\]]+\]|[^\[]+/g);
      return parts.every(part => simple(part));
    };
    el.matches = selector => el._matches(selector);
    el.getElementsByClassName = name => el.querySelectorAll('.' + name);
    el.closest = selector => {
      for (let p = el; p; p = p.parentElement) if (p._matches(selector)) return p;
      return null;
    };
    el.contains = node => {
      for (let p = node; p; p = p.parentElement) if (p === el) return true;
      return false;
    };
    Object.defineProperties(el, {
      isConnected: { get: () => doc.body.children.some(list => list.contains(el)) },
      firstElementChild: { get: () => el.children[0] },
      lastElementChild: { get: () => el.children.at(-1) },
      nextElementSibling: { get: () => el.parentElement?.children[el.parentElement.children.indexOf(el) + 1] },
      previousElementSibling: { get: () => el.parentElement?.children[el.parentElement.children.indexOf(el) - 1] },
    });
    el.getBoundingClientRect = () => ({ left: 12, bottom: 32 });
    el.click = () => el.dispatch('click');
    el.dispatchEvent = event => el.dispatch(event.type, event);
    return el;
  }
  doc.createElement = element;
  for (const id of ['channel-list', 'dm-list', 'online-users', 'messages']) {
    const list = element('div');
    list.id = id;
    list.tabIndex = 0;
    doc.body.appendChild(list);
  }
  const NodeFilter = { SHOW_ELEMENT: 1, FILTER_ACCEPT: 1, FILTER_REJECT: 2, FILTER_SKIP: 3 };
  doc.createTreeWalker = (root, _, filter) => {
    const visible = () => root.querySelectorAll('*').filter(el => filter.acceptNode(el) === NodeFilter.FILTER_ACCEPT);
    return {
      firstChild() { return visible()[0]; },
      lastChild() { return visible().at(-1); },
      nextSibling() { const rows = visible(); return rows[rows.indexOf(this.currentNode) + 1]; },
      previousSibling() { const rows = visible(); return rows[rows.indexOf(this.currentNode) - 1]; },
    };
  };
  class Observer {
    constructor(cb) { this.cb = cb; }
    observe(list) { observers.set(list, this.cb); }
    disconnect() {}
  }
  class MouseEvent {
    constructor(type, init) { this.type = type; Object.assign(this, init); }
  }
  vm.runInNewContext(read('public/js/list-navigation.js'), { document: doc, MutationObserver: Observer, NodeFilter,
    CSS: { escape: String }, window: { app: {}, navigator: { platform }, getSelection: () => ({ isCollapsed: true }) }, MouseEvent });
  return { doc, element, observers };
}

test('member headings introduce named lists while the keyboard moves between groups', () => {
  assert.match(read('public/app.html'), /id="online-users" role="group" tabindex="0"/);
  const { doc, element, observers } = navigation();
  const members = doc.getElementById('online-users');
  const groupRows = observers.get(members);
  let ranges = 0;
  doc.createRange = () => {
    let start, end;
    return {
      setStartAfter(heading) { start = members.children.indexOf(heading) + 1; },
      setEndAfter(last) { end = members.children.indexOf(last) + 1; },
      surroundContents(list) {
        const children = members.children;
        list.append(...children.slice(start, end));
        members.replaceChildren(...children.slice(0, start), list, ...children.slice(end));
        ranges++;
      },
    };
  };
  const heading = name => {
    const h = element('h6');
    h.className = 'user-group-label';
    h.textContent = name;
    return h;
  };
  const row = id => {
    const el = element('div');
    el.setAttribute('role', 'listitem');
    el.setAttribute('data-user-id', id);
    return el;
  };
  const admins = heading('Admins — 2'), online = heading('Online — 1');
  const a = row('1'), b = row('2'), c = row('3');
  members.append(admins, a, b, online, c);
  groupRows();
  groupRows();
  assert.equal(ranges, 2);
  const lists = members.querySelectorAll('[role="list"]');
  assert.deepEqual(members.children, [admins, lists[0], online, lists[1]]);
  assert.deepEqual(lists.map(list => doc.getElementById(list.getAttribute('aria-labelledby')).textContent), ['Admins — 2', 'Online — 1']);
  assert.deepEqual(lists[0].children, [a, b]);
  assert.deepEqual(lists[1].children, [c]);
  members.dispatch('focusin');
  assert.equal(doc.activeElement, a);
  members.dispatch('keydown', { key: 'ArrowDown', target: a });
  members.dispatch('keydown', { key: 'ArrowDown', target: b });
  assert.equal(doc.activeElement, c);

  const restoreFocus = observers.get(members);
  const fresh = row('3'), offline = heading('Offline — 1');
  members.replaceChildren(offline, fresh);
  doc.activeElement = doc.body;
  groupRows();
  restoreFocus();
  assert.equal(fresh.parentElement.getAttribute('aria-labelledby'), offline.id);
  assert.equal(doc.activeElement, fresh);
  const status = element('p');
  status.setAttribute('role', 'status');
  members.replaceChildren(status);
  groupRows();
  assert.deepEqual(members.children, [status]);
});

test('the same row stop joins and expands voice rooms in a category and in Voice Rooms', () => {
  const { doc, element, observers } = navigation();
  const list = doc.getElementById('channel-list');
  const section = element('section');
  section.setAttribute('data-habitat-rooms', '');
  const joined = [];
  function room(code, parent) {
    const row = element('div');
    row.setAttribute('role', 'listitem');
    row.setAttribute('data-code', code);
    row.setAttribute('data-habitat-room-row', '');
    row.setAttribute('data-habitat-voice-room', '');
    const name = element('button');
    row.append(name);
    const people = element('div');
    people.className = 'channel-voice-users';
    parent.append(row, people);
    row.addEventListener('click', () => joined.push(code));
    return { row, name, people };
  }
  const filed = room('studio', list);
  const loose = room('lobby', section);
  list.append(section);
  list.dispatch('focusin');
  const press = key => list.dispatch('keydown', { key, target: doc.activeElement });
  for (const { row, name, people } of [filed, loose]) {
    assert.equal(doc.activeElement, row);
    assert.equal(name.tabIndex, 0);
    press('ArrowLeft');
    assert.equal(people.hidden, true);
    assert.equal(row.getAttribute('aria-expanded'), 'false');
    press('ArrowRight');
    assert.equal(people.hidden, false);
    assert.equal(row.getAttribute('aria-expanded'), 'true');
    press('Enter');
    press('ArrowDown');
  }
  assert.deepEqual(joined, ['studio', 'lobby']);
  assert.equal(filed.name.tabIndex, -1);
  loose.row.remove();
  loose.people.remove();
  const recategorized = room('lobby', list);
  doc.activeElement = doc.body;
  observers.get(list)();
  assert.equal(doc.activeElement, recategorized.row);
});

for (const [listId, attr] of [['channel-list', 'data-code'], ['dm-list', 'data-code'],
  ['online-users', 'data-user-id'], ['messages', 'data-msg-id']]) {
  test(listId + ' moves across visible rows, preserves shortcuts, invokes native actions and restores by identity', () => {
    const { doc, element, observers } = navigation();
    const list = doc.getElementById(listId);
    let clicks = 0, menus = 0;
    function row(id) {
      const el = element(listId === 'messages' ? 'li' : 'div');
      if (listId !== 'messages') el.setAttribute('role', 'listitem');
      el.setAttribute(attr, id);
      el.addEventListener('click', () => clicks++);
      el.addEventListener('contextmenu', e => { menus++; assert.equal(e.clientY, 32); });
      return el;
    }
    const a = row('a'), b = row('b'), c = row('c');
    b.style.display = 'none';
    list.append(a, b, c);
    list.dispatch('focusin');
    const key = (k, mods = {}) => list.dispatch('keydown', { key: k, target: doc.activeElement, ...mods });
    key('Home');
    assert.equal(doc.activeElement, a);
    assert.equal(key('ArrowDown', { altKey: true }).defaultPrevented, false);
    key('ArrowDown');
    assert.equal(doc.activeElement, c);
    assert.equal(a.tabIndex, -1);
    assert.equal(c.tabIndex, 0);
    key('ArrowUp');
    assert.equal(doc.activeElement, a);
    key('End');
    key('Enter');
    key('ContextMenu');
    key('F10', { shiftKey: true });
    assert.equal(menus, listId === 'messages' ? 3 : 2);
    assert.equal(clicks, listId === 'messages' ? 0 : 1);
    const fresh = row('c');
    list.replaceChildren(row('new'), fresh, row('a'));
    doc.activeElement = doc.body;
    observers.get(list)();
    assert.equal(doc.activeElement, fresh);
    assert.equal(fresh.tabIndex, 0);
    assert.equal(list.tabIndex, -1);
    assert.equal(key('x').defaultPrevented, false);
  });
}

test('the neighbour focused after a pointer closes a DM owns the next arrow key and its row buttons', () => {
  const { doc, element } = navigation();
  const list = doc.getElementById('dm-list');
  const pair = ['a', 'b'].map(code => {
    const row = element('div');
    row.setAttribute('role', 'listitem');
    row.setAttribute('data-code', code);
    row.append(element('button'));
    return row;
  });
  list.append(...pair);
  doc.listeners.pointerdown.forEach(listener => listener());
  list.dispatch('habitat:focus-dm-row', { detail: pair[1] });
  assert.equal(doc.activeElement, pair[1]);
  assert.equal(pair[1].firstElementChild.tabIndex, 0);
  assert.equal(list.tabIndex, -1);
  list.dispatch('keydown', { key: 'ArrowUp', target: pair[1] });
  assert.equal(doc.activeElement, pair[0]);
  assert.equal(pair[1].firstElementChild.tabIndex, -1);
});

test('message keys use the available toolbar action and never delete without asking', () => {
  const { doc, element } = navigation();
  const list = doc.getElementById('messages');
  const row = element('li');
  row.setAttribute('data-msg-id', '91');
  list.append(row);
  list.dispatch('focusin');
  const clicks = [];
  let editable = true;
  row.querySelector = selector => {
    const action = selector.match(/button\[data-action="(edit|reply|delete)"\]:not\(\[hidden\]\)/)?.[1];
    if (!action || (action === 'edit' && !editable)) return null;
    return { dispatchEvent: event => clicks.push([action, !!event.shiftKey]) };
  };
  function key(key, more = {}) {
    return list.dispatch('keydown', { key, target: row, ...more });
  }
  key('e');
  key('r');
  key('Delete');
  key('Delete', { shiftKey: true });
  editable = false;
  assert.equal(key('e').defaultPrevented, false);
  assert.equal(key('e', { target: element('textarea') }).defaultPrevented, false);
  // Shift+Delete is left alone: from the keyboard a deletion always asks first.
  assert.deepEqual(clicks, [['edit', false], ['reply', false], ['delete', false]]);
});

test('the key a Mac labels delete asks to delete the focused message; elsewhere Backspace is left alone', () => {
  for (const [platform, expected] of [['MacIntel', ['delete']], ['Win32', []]]) {
    const { doc, element } = navigation(platform);
    const list = doc.getElementById('messages');
    const row = element('li');
    row.setAttribute('data-msg-id', '7');
    list.append(row);
    list.dispatch('focusin');
    const clicks = [];
    row.querySelector = selector => /data-action="delete"/.test(selector) ? { dispatchEvent: () => clicks.push('delete') } : null;
    const event = list.dispatch('keydown', { key: 'Backspace', target: row });
    list.dispatch('keydown', { key: 'Backspace', target: row, shiftKey: true });
    assert.deepEqual(clicks, expected, platform);
    assert.equal(event.defaultPrevented, platform === 'MacIntel');
  }
});

test('message names include the author and time and follow the visible excerpt', () => {
  const methods = vm.runInNewContext(read('public/js/modules/app-messages.js')
    .replace('export default {', '({').replace(/};\s*$/, '})'), { t: key => key });
  const row = makeDocument().createElement('li');
  row.localName = 'li';
  Object.assign(row.dataset, { username: 'Ada', timeShort: '08:15', rawContent: 'hello ||secret||!', userId: '1' });
  const label = () => { methods._labelMessageRow(row); return row.getAttribute('aria-label'); };
  assert.equal(label(), 'Ada, 08:15, hello …!');
  row.dataset.nsfw = '1';
  assert.equal(label(), 'Ada, 08:15, msg_toolbar.nsfw_hidden');
  row.dataset.nsfwShown = '1';
  row.dataset.burnSeconds = '30';
  assert.equal(label(), 'Ada, 08:15, messages.burn_reveal');
  row.dataset.burnStartedAt = '2026-01-22T08:15:00Z';
  assert.equal(label(), 'Ada, 08:15, hello …!');
  row.classList.add('message-burned');
  assert.equal(label(), 'Ada, 08:15, messages.burn_done');
});

test('a click on a row does not count as entering the list by keyboard', () => {
  const source = read('public/js/list-navigation.js');
  assert.match(source, /document\.addEventListener\('pointerdown', \(\) => \{ pointer = true;/);
  assert.match(source, /document\.addEventListener\('keydown', event => \{ pointer = false;/);
  const focusin = source.slice(source.indexOf("list.addEventListener('focusin'"), source.indexOf("list.addEventListener('focusout'"));
  assert.ok(focusin.indexOf('if (pointer) return;') > 0);
  assert.ok(focusin.indexOf('if (pointer) return;') < focusin.indexOf('select('));
});

test('signing in works without the form helper and never puts an error under a hidden field', () => {
  const auth = read('public/js/auth.js');
  assert.match(auth, /const Form = typeof HabitatForm !== 'undefined' \? HabitatForm/);
  assert.doesNotMatch(auth, /HabitatForm\./);
  assert.match(auth, /invalidField && Form\.invalid && invalidField\.getClientRects\(\)\.length/);
});

test('Grafit presses buttons and server bubbles at one scale and keeps list rows full width', () => {
  const theme = read('themes/habitat-grafit.theme.css');
  assert.match(theme, /--hb-press: \.96;/);
  const press = theme.split('scale: var(--hb-press);')[0].split('}').at(-1);
  for (const selector of ['button', '.server-icon', ':disabled', '[aria-disabled="true"]',
    '.channel-item', '.dm-item', '.user-item', '[data-habitat-menu] *']) assert.ok(press.includes(selector), selector);
  assert.match(theme, /:is\(\.channel-item, \.dm-item, \.user-item, \.channel-voice-user\)[^{}]*:active[^{}]*\{\s*background: var\(--bg-active\)/);
  assert.doesNotMatch(theme, /\.server-icon[^{}]*:active\s*\{[^}]*background(?:-color)?: var\(--bg-active\)/);
  assert.doesNotMatch(theme + layout, /:active\s*\{\s*(?:opacity: \.75|scale: 0\.94)/);
});

test('touch release restores hover surfaces while preserving selection and keyboard menu focus', () => {
  const theme = read('themes/habitat-grafit.theme.css');
  const groups = [...theme.matchAll(/@media \(hover: none\) \{([\s\S]*?)\n\}/g)].map(match => match[1]);
  const touch = groups.find(group => group.includes('.channel-item:not(.active, :active):hover'));
  assert.ok(touch);
  assert.match(touch, /\.channel-item:not\(\.active, :active\):hover \{\s*background: transparent/);
  assert.match(touch, /\.mobile-server-item\):hover:not\(:active, :focus-visible\) \{\s*background: transparent/);
  assert.match(touch, /\.mobile-server-item\):active:not\(:disabled, \[aria-disabled="true"\], \.cfn-disabled\)[^{}]*\{\s*background: var\(--bg-active\)/);
  for (const selector of ['.user-item', '.msg-toolbar', '[data-habitat-tools]', '.channel-header']) assert.ok(touch.includes(selector), selector);
  assert.match(theme, /@media \(hover: hover\) \{\s*html\[data-habitat-layout\] \.channel-header [^{}]*:not\(:disabled, \[aria-disabled="true"\]\)[^{}]*:hover \{\s*color: var\(--text-primary\); background: transparent;/);
  for (const selector of ['[data-habitat-tools] > button', '[data-habitat-dialog] footer button[type="submit"]']) {
    assert.ok(layout.includes(selector + ':enabled:not([aria-disabled="true"]):hover'));
    assert.ok(!layout.includes(selector + ':hover'));
  }
  assert.match(theme, /footer button\[type="submit"\]:is\(:disabled, \[aria-disabled="true"\]\) \{\s*background: var\(--accent\)/);
});

test('selected phone tabs use their silhouette and leave the count as the unread mark', () => {
  const theme = read('themes/habitat-grafit.theme.css');
  assert.match(theme, /\[data-habitat-tabs\] button\[aria-selected="true"\]::after \{ content: none; \}/);
  assert.match(theme, /\[data-habitat-tabs\] \[aria-selected="true"\] > \[data-habitat-mark="home"\] \{\s*--hb-mark-image: var\(--hb-icon-home-on/);
  assert.match(theme, /\[aria-controls="dm-pane"\]\[aria-selected="true"\] > \[data-habitat-mark\] \{ --hb-mark-image: var\(--hb-icon-chat-on\)/);
  for (const [mark, icon] of [['home', 'home'], ['envelope', 'chat']]) {
    const selector = '[data-habitat-tabs] [aria-selected="true"] > [data-habitat-mark="' + mark + '"]';
    assert.ok(theme.split(selector + ' {')[1].split('}')[0].includes('var(--hb-icon-' + icon + '-on,'));
  }
  assert.match(theme, /\[data-habitat-tabs\] button\[aria-selected="true"\] \{ color: var\(--text-primary\)/);
  assert.match(theme, /\[data-habitat-count\]:not\(:empty\)/);
});

test('live notice actions join history navigation without taking a stored message ID', () => {
  const { doc, element } = navigation();
  const list = doc.getElementById('messages');
  const message = element('li');
  message.setAttribute('data-msg-id', '24');
  const row = element('div');
  row.className = 'system-action-row';
  const action = element('button');
  action.className = 'system-action';
  action.tabIndex = -1;
  let activations = 0;
  action.addEventListener('click', () => activations++);
  row.append(action);
  list.append(message, row);
  list.dispatch('focusin');
  assert.equal(doc.activeElement, row);
  assert.equal(action.tabIndex, 0);
  for (const key of ['Enter', ' ']) list.dispatch('keydown', { key, target: row });
  assert.equal(activations, 2);
  list.dispatch('keydown', { key: 'ArrowUp', target: row });
  assert.equal(doc.activeElement, message);
  assert.equal(action.tabIndex, -1);
});
