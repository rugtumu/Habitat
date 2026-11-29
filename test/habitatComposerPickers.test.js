'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { makeDocument } = require('./fakeDom');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const theme = read('themes/habitat-grafit.theme.css');

function setup(coarse = false) {
  const document = makeDocument();
  document.documentElement = document.createElement('html');
  const context = vm.createContext({
    document, Event, t: key => key,
    window: { innerHeight: 900, innerWidth: coarse ? 375 : 1440, matchMedia: () => ({ matches: coarse }) },
    getComputedStyle: () => ({ getPropertyValue: () => coarse ? '1' : '' }),
  });
  const app = {};
  for (const file of ['app-emoji-picker.js', 'app-gif-picker.js']) {
    const source = read('public/js/modules/' + file).replace('export default', 'return');
    Object.assign(app, vm.runInContext('(() => {' + source + '})()', context));
  }
  const add = (id, tag = 'div') => {
    const el = document.createElement(tag);
    el.id = id;
    document.body.appendChild(el);
    return el;
  };
  Object.assign(app, {
    emojiNames: { '👋': 'wave hello', '😀': 'grinning happy' },
    emojiCategories: { People: ['👋'], Smileys: ['😀'] },
    _skinTone: 'medium', _emojiSearch: () => [], _switchGifTab() {},
  });
  const picker = add('emoji-picker');
  const draft = add('message-input', 'textarea');
  return { document, app, add, picker, draft };
}

test('the category rail uses named Grafit marks while its accessible names remain localized', () => {
  const { app, picker } = setup();
  const categories = { Smileys: 'emoji', People: 'user', Animals: 'paw', Food: 'apple', Activities: 'gamepad',
    Travel: 'globe', Objects: 'box', Symbols: 'heart', Platforms: 'screen', Flags: 'flag', Custom: 'palette', Favorites: 'star' };
  app.emojiCategories = Object.fromEntries(Object.keys(categories).map(key => [key, []]));
  app._toggleEmojiPicker();
  const tabs = picker.querySelectorAll('.emoji-tab');
  assert.equal(tabs.length, Object.keys(categories).length);
  for (const [category, icon] of Object.entries(categories)) {
    const tab = tabs.find(el => el.getAttribute('aria-label') === 'emoji.categories.' + category.toLowerCase());
    assert.equal(tab.firstChild.getAttribute('data-habitat-mark'), icon);
    assert.equal(tab.firstChild.getAttribute('aria-hidden'), 'true');
    assert.ok(theme.includes('--hb-icon-' + icon + ': url('));
  }
});

test('hover, focus and keyboard selection preview the actual emoji, including its skin tone and image', () => {
  const { app, picker, document } = setup();
  app._toggleEmojiPicker();
  const grid = picker.querySelector('.emoji-grid');
  const preview = picker.querySelector('.emoji-preview');
  const [wave, grin] = grid.querySelectorAll('.emoji-item');
  assert.equal(preview.textContent, '👋🏽:wave:');
  grin.removeAttribute('title');
  grid.dispatch('pointerover', { target: { closest: () => grin } });
  assert.equal(preview.textContent, '😀:grinning:');
  const custom = document.createElement('button');
  const image = document.createElement('img');
  image.setAttribute('src', '/emoji/custom.png');
  custom.appendChild(image);
  custom.setAttribute('aria-label', ':custom:');
  grid.dispatch('focusin', { target: { closest: () => custom } });
  assert.equal(preview.textContent, ':custom:');
  assert.equal(preview.querySelector('img').getAttribute('src'), '/emoji/custom.png');
  assert.equal(image.parentNode, custom);
  const all = picker.querySelectorAll.bind(picker);
  picker.querySelectorAll = selector => selector === '.emoji-grid .emoji-item' ? [wave, grin] : all(selector);
  grin.scrollIntoView = () => {};
  picker.dispatch('keydown', { key: 'ArrowRight', target: { closest: () => null } });
  assert.equal(preview.textContent, '😀:grinning:');
  const search = picker.querySelector('.emoji-search-input');
  search.value = 'no matches';
  search.dispatch('input');
  assert.equal(preview.textContent, '');
});

test('inserting an emoji replaces the selection and notifies the draft input once', () => {
  const { app, picker, draft } = setup();
  app._toggleEmojiPicker();
  draft.value = 'aXXb';
  draft.selectionStart = 1;
  draft.selectionEnd = 3;
  const inputs = [];
  draft.dispatchEvent = event => inputs.push([event.type, event.bubbles, draft.value, draft.selectionStart, draft.selectionEnd]);
  picker.querySelector('.emoji-item').dispatch('click');
  const caret = 'a👋🏽'.length;
  assert.deepEqual(inputs, [['input', true, 'a👋🏽b', caret, caret]]);
});

test('sticker search takes focus on desktop and its sheet takes focus on a touch phone', () => {
  for (const coarse of [false, true]) {
    const { app, picker, document } = setup(coarse);
    app._emojiPickerSection = 'sticker';
    app._toggleEmojiPicker();
    assert.equal(document.activeElement, coarse ? picker : picker.querySelector('.emoji-search-input'));
  }
});

test('switching from a floating thread emoji picker to GIFs returns it to the composer', () => {
  const { app, picker, add, document } = setup();
  const composer = add('message-input-area');
  composer.appendChild(picker);
  const trigger = add('thread-emoji-btn', 'button');
  trigger.getBoundingClientRect = () => ({ top: 400, left: 80 });
  picker.style.removeProperty = key => delete picker.style[key];
  app._toggleEmojiPicker(trigger);
  assert.equal(picker.parentNode, document.body);
  add('gif-picker');
  add('gif-search-input', 'input');
  app._toggleGifPicker('main');
  assert.equal(picker.parentNode, composer);
  assert.equal(picker._havenOrigParent, null);
  assert.equal(picker.style.display, 'none');
  assert.equal(document.getElementById('gif-picker').style.display, 'flex');
});

test('GIFs keep natural proportions in two scrolling columns with room for the setup and retry actions', () => {
  assert.match(theme, /#gif-picker \.emoji-browser \{[^}]*overflow-y: auto/);
  assert.match(theme, /#gif-picker \.gif-picker-tabs \{[^}]*position: sticky/);
  assert.match(theme, /#gif-picker #gif-grid \{[^}]*columns: 2[^}]*max-height: none/);
  assert.match(theme, /#gif-grid \.gif-item \{[^}]*break-inside: avoid/);
  assert.match(theme, /#gif-grid \.gif-pick img \{[^}]*aspect-ratio: auto 4 \/ 3/);
  assert.match(theme, /#gif-grid > :is\(\.surface-state, \.gif-setup-guide\) \{[^}]*column-span: all/);
});

test('sticker tiles and GIF favorite controls keep their position under the pointer in both palettes', () => {
  assert.match(theme, /#emoji-picker :is\(\.sticker-picker-item, \.sticker-pack-btn\) \{[^}]*transform: none; transition: none/);
  assert.match(theme, /#emoji-picker \.sticker-picker-item:is\(:hover, :focus-visible\) \{[^}]*var\(--bg-hover\)/);
  assert.match(theme, /#gif-grid \.gif-fav-btn \{[^}]*var\(--hb-on-media\)[^}]*transform: none; transition: opacity/);
  assert.match(theme, /#gif-grid \.gif-fav-btn::before \{[^}]*mask: var\(--hb-icon-star\)/);
  assert.match(theme, /#gif-grid \.gif-fav-btn\.favorited \{[^}]*var\(--accent-text\)[^}]*var\(--accent\)/);
});

test('an empty Favorites section explains the long press on touch and the mouse and keyboard ways elsewhere', () => {
  for (const coarse of [false, true]) {
    const { app, picker } = setup(coarse);
    app._getEmojiFavorites = () => [];
    app._toggleEmojiPicker();
    const hint = picker.querySelector('.emoji-fav-hint');
    assert.equal(hint.textContent, coarse ? 'habitat.favoritesHintTouch' : 'emoji.favorites_hint');
  }
  const en = JSON.parse(read('public/locales/en.json'));
  assert.doesNotMatch(en.habitat.favoritesHintTouch, /right-click|Alt/i);
});

test('the floating desktop emoji picker takes Discord\'s size and nine emoji per row, leaving the touch sheet alone', () => {
  const block = theme.match(/@media \(min-width: 901px\) and \(pointer: fine\) \{\n  :is\(#emoji-picker, #gif-picker, \.reaction-full-picker:not\(\.quick-emoji-editor\)\):not\(\[data-habitat-sheet\]\) \{[\s\S]*?\n\}/)?.[0];
  assert.ok(block);
  assert.match(block, /:not\(\[data-habitat-sheet\]\) \{[^}]*width: 31.125rem; height: 27.75rem/);
  assert.match(block, /\.emoji-cat-grid \{ grid-template-columns: repeat\(9, minmax\(0, 1fr\)\); \}/);
  assert.match(block, /\.emoji-item \{[^}]*aspect-ratio: 1; font-size: var\(--hb-text-2xl\)/);
  assert.match(block, /:is\(\.emoji-grid, \.sticker-grid\) \{ max-height: none; \}/);
});

test('the three expression sections preserve the sending context and opener in every composer', () => {
  for (const target of ['main', 'thread', 'dmpip']) {
    const { app, picker, add, document } = setup();
    const home = add('composer');
    home.appendChild(picker);
    const gif = add('gif-picker');
    home.appendChild(gif);
    add('gif-search-input', 'input');
    const opener = add('opener', 'button');
    opener.getBoundingClientRect = () => ({ left: 1200, top: 700, bottom: 736 });
    picker.offsetWidth = gif.offsetWidth = 498;
    picker.offsetHeight = gif.offsetHeight = 444;
    picker.style.removeProperty = key => delete picker.style[key];
    const field = target === 'main' ? document.getElementById('message-input')
      : add(target === 'thread' ? 'thread-input' : 'dm-pip-input', 'textarea');
    app._emojiPickerContext = target;
    app._toggleEmojiPicker(target === 'main' ? null : opener, opener);
    const choose = (panel, active, next) => {
      const buttons = panel.querySelectorAll('.emoji-section-tab');
      assert.deepEqual(buttons.map(b => b.dataset.expression), ['gif', 'sticker', 'emoji']);
      assert.deepEqual(buttons.filter(b => b.getAttribute('aria-selected') === 'true').map(b => b.dataset.expression), [active]);
      assert.equal(buttons[0].parentNode.getAttribute('role'), 'tablist');
      assert.ok(buttons.every(b => b.getAttribute('role') === 'tab'));
      const selected = buttons.find(b => b.dataset.expression === active);
      assert.equal(selected.getAttribute('aria-controls'), 'expression-panel-' + active);
      selected.dispatch('keydown', { key: 'End' });
      assert.equal(document.activeElement, buttons.at(-1));
      buttons.find(b => b.dataset.expression === next).dispatch('click');
    };
    choose(picker, 'emoji', 'gif');
    assert.equal(picker.style.display, 'none');
    assert.equal(app._gifTarget, target);
    assert.equal(gif._opener, opener);
    choose(gif, 'gif', 'sticker');
    assert.equal(gif.style.display, 'none');
    assert.ok(picker.querySelector('.sticker-grid'));
    assert.equal(picker._opener, opener);
    assert.equal(app._emojiPickerContext, target);
    if (target !== 'main') {
      assert.equal(app._activeEditTextarea, field);
      assert.equal(picker.style.left, '934px');
    }
  }
});

test('a member without a GIF provider sees only Stickers and Emoji in the composer', () => {
  const { app, picker, add, document } = setup();
  add('gif-picker');
  document.documentElement.setAttribute('data-no-gif', '');
  app._toggleEmojiPicker();
  assert.deepEqual(picker.querySelectorAll('.emoji-section-tab').map(b => b.dataset.expression), ['sticker', 'emoji']);
});

test('a channel that hides the GIF button is not offered GIFs, while a DM pop-out keeps them', () => {
  for (const [context, expected] of [['main', ['sticker', 'emoji']], ['thread', ['sticker', 'emoji']], ['dmpip', ['gif', 'sticker', 'emoji']]]) {
    const { app, picker, add } = setup();
    add('gif-picker');
    // Haven hides the main GIF button where the channel's text is off.
    add('gif-btn', 'button').style.display = 'none';
    app._emojiPickerContext = context;
    app._toggleEmojiPicker();
    assert.deepEqual(picker.querySelectorAll('.emoji-section-tab').map(b => b.dataset.expression), expected, context);
  }
});

test('full reactions share shortcode previews, category marks and the saved skin tone', () => {
  const { app } = setup();
  app._findNamedEmoji = () => null;
  const sent = [];
  const { searchRow, browser, preview } = app._reactionBrowser(true, (emoji, value) => sent.push(value));
  assert.ok(searchRow.querySelector('.emoji-skin-btn'));
  assert.equal(browser.querySelector('.emoji-tab').firstChild.getAttribute('data-habitat-mark'), 'user');
  assert.equal(preview.textContent, '👋🏽:wave:');
  const grin = browser.querySelectorAll('.reaction-full-btn')[1];
  assert.equal(grin.title, ':grinning:');
  browser.querySelector('.reaction-full-grid').dispatch('focusin', { target: { closest: () => grin } });
  assert.equal(preview.textContent, '😀:grinning:');
  browser.querySelector('.reaction-full-btn').dispatch('click');
  assert.deepEqual(sent, ['👋🏽']);
});

test('an unconfigured GIF picker has one role-specific status and keeps key entry in Admin', () => {
  const { app, add } = setup();
  const grid = add('gif-grid');
  for (const admin of [false, true]) {
    app.user = { isAdmin: admin };
    app._showGifSetupGuide(grid);
    assert.match(grid.innerHTML, /role="status"/);
    assert.ok(grid.innerHTML.includes(admin ? 'habitat.gifSetupNote' : 'gifs.setup.unavailable_desc'));
    assert.doesNotMatch(grid.innerHTML, /<input|<ol/);
  }
  assert.match(read('public/app.html'), /id="admin-giphy-key-input"/);
});

test('Add uses the shared palette shadow, a bounded popover and a fixed icon column on touch', () => {
  assert.match(theme, /\.open\[role="menu"\] \{[^}]*box-shadow: var\(--hb-elev-popover\)/);
  assert.match(theme, /\.open\[role="menu"\]:not\(\[data-habitat-sheet\]\) \{[^}]*width: 15rem/);
  assert.match(theme, /\[role="menu"\]\.open > button::before \{[^}]*width: 1\.25rem; height: 1\.25rem/);
  assert.match(theme, /@media \(pointer: coarse\) \{\s*#message-input-area \[role="menu"\]\.open > button \{ min-height: 3rem/);
});
