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
  const context = vm.createContext({
    document, Event, t: key => key,
    window: { innerWidth: coarse ? 375 : 1440, matchMedia: () => ({ matches: coarse }) },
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
  const block = theme.match(/@media \(min-width: 901px\) and \(pointer: fine\) \{\n  #emoji-picker:not\(\[data-habitat-sheet\]\) \{[\s\S]*?\n\}/)?.[0];
  assert.ok(block);
  assert.match(block, /#emoji-picker:not\(\[data-habitat-sheet\]\) \{[^}]*width: 31.125rem; height: 27.75rem/);
  assert.match(block, /\.emoji-cat-grid \{ grid-template-columns: repeat\(9, minmax\(0, 1fr\)\); \}/);
  assert.match(block, /\.emoji-item \{[^}]*aspect-ratio: 1; font-size: var\(--hb-text-2xl\)/);
  assert.match(block, /:is\(\.emoji-grid, \.sticker-grid\) \{ max-height: none; \}/);
});
