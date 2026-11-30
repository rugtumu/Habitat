'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const { makeDocument } = require('./fakeDom');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const theme = read('themes/habitat-grafit.theme.css');
const composer = read('public/js/modules/app-composer.js').replace('export default {', '({').replace(/};\s*$/, '})');
const open = (doc, coarse = false) => vm.runInNewContext(composer, {
  document: doc, window: { innerWidth: 800, matchMedia: () => ({ matches: coarse }) },
  t: (key, params) => params?.action ? key + ' ' + params.action : 'translated ' + key,
});

test('the reply band puts the author first and draws both native actions on the joined surface', () => {
  const html = read('public/app.html');
  const reply = html.slice(html.indexOf('id="reply-bar"'), html.indexOf('id="image-queue-bar"'));
  assert.match(reply, /reply-ping-btn[^>]*aria-pressed="true"/);
  // Discord's "@ ON" pill: the main bar writes the mention state beside the @.
  assert.match(reply, /<span class="reply-ping-state" aria-hidden="true"><\/span><\/button>/);
  assert.match(theme, /#reply-bar \.reply-ping-state \{ display: inline; \}/);
  assert.match(read('public/css/style-emoji-reactions-threads.css'), /\.reply-ping-state \{ display: none; \}/);
  assert.match(read('public/js/modules/app-message-content.js'), /t\('habitat\.replyingTo', \{ author: this\._escapeHtml\(author\) \}\)/);
  assert.match(reply, /id="reply-preview-text"/);
  assert.match(reply, /id="reply-close-btn"/);
  assert.match(theme, /#message-area > #reply-bar \{[^}]*background: color-mix\([^)]*var\(--bg-input\)[^}]*var\(--hb-rail\)/);
  assert.match(theme, /#reply-bar \.reply-bar-text \{[^}]*order: -1/);
  assert.match(theme, /#reply-bar \.reply-ping-btn\[aria-pressed="true"\] \{[^}]*var\(--accent\)/);
  assert.match(theme, /#reply-bar \.reply-bar-close::before \{[^}]*var\(--hb-icon-at\)/);
  assert.match(theme, /#reply-bar #reply-close-btn::before \{[^}]*var\(--hb-icon-close-circle\)/);
});

test('inline edit explains Escape and Enter only where plain Enter saves', () => {
  for (const [coarse, hideSend, showHint] of [[false, false, true], [true, false, false], [true, true, true]]) {
    const doc = makeDocument();
    doc.documentElement = doc.createElement('html');
    if (hideSend) doc.documentElement.setAttribute('data-hide-send-btn', '');
    const app = open(doc, coarse);
    for (const editing of [false, true]) {
      const grip = doc.createElement('div');
      if (editing) grip.className = 'edit-resizer';
      const hints = [];
      grip.after = hint => hints.push(hint);
      app._bindInputResizer(grip);
      app._bindInputResizer(grip);
      assert.equal(hints.length, editing && showHint ? 1 : 0);
      if (hints.length) {
        // "escape to cancel • enter to save": the action words press the editor's own buttons.
        const hint = hints[0];
        assert.equal(hint.textContent, 'habitat.editEscape translated habitat.editCancel • habitat.editEnter translated habitat.editSave');
        const [cancel, save] = hint.querySelectorAll('button');
        const pressed = [];
        const host = doc.createElement('div');
        host.append(hint);
        for (const name of ['edit-cancel-btn', 'edit-save-btn']) {
          const native = doc.createElement('button');
          native.className = name;
          native.click = () => pressed.push(name);
          host.append(native);
        }
        for (const button of [cancel, save]) button.dispatch('click', { stopPropagation() {} });
        assert.deepEqual(pressed, ['edit-cancel-btn', 'edit-save-btn']);
        assert.equal(save.type, 'button');
      }
    }
  }
  assert.match(theme, /\.editing \.edit-emoji-btn::before \{[^}]*var\(--hb-icon-emoji\)/);
  assert.match(theme, /\.editing \.edit-shortcuts ~ \.edit-actions :is\(\.edit-save-btn, \.edit-cancel-btn\) \{ display: none; \}/);
});

test('a queued picture keeps its filename when Haven takes the title, including after a queue redraw', () => {
  const doc = makeDocument();
  for (const id of ['message-input', 'send-btn', 'schedule-text', 'image-queue-bar']) {
    const node = doc.createElement('div');
    node.id = id;
    doc.body.append(node);
  }
  open(doc)._bindComposer();
  const queue = doc.getElementById('image-queue-bar');
  for (const filename of ['photo.png', 'drawing <final>.png']) {
    const card = doc.createElement('div');
    const img = doc.createElement('img');
    card.className = 'image-queue-thumb';
    card.title = img.alt = filename;
    card.append(img);
    queue.replaceChildren(card);
    img.closest = selector => card._matches(selector) ? card : null;
    // Haven takes the title during the document's capture phase.
    card.removeAttribute('title');
    queue.dispatch('pointerover', { target: img });
    assert.equal(card.dataset.habitatFilename, filename);
  }
  assert.match(theme, /\.image-queue-thumb:not\(\[title\]\)::before \{ content: attr\(data-habitat-filename\)/);
  assert.match(theme, /#image-queue-bar \.image-queue-thumb img \{[^}]*aspect-ratio: 1; object-fit: contain/);
});

test('file previews and the native removal action use Grafit artwork and keyboard feedback', () => {
  assert.match(theme, /#image-queue-bar \.file-queue-chip-icon \{[^}]*font-size: 0;[^}]*var\(--hb-icon-paperclip\)/);
  assert.match(theme, /#image-queue-bar \.image-queue-remove::before \{[^}]*var\(--hb-icon-trash\)/);
  assert.match(theme, /#image-queue-bar \.image-queue-remove:is\(:hover, :focus-visible\) \{[^}]*var\(--danger\)/);
  assert.match(theme, /#image-queue-bar \.image-queue-spoiler:is\(:hover, :focus-visible\) \{[^}]*var\(--accent\)/);
});
