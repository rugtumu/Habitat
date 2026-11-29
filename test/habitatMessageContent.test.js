'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { makeDocument } = require('./fakeDom');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const theme = read('themes/habitat-grafit.theme.css');
const light = read('themes/habitat-grafit-light.theme.css');
const rules = selector => {
  const start = theme.indexOf('\n' + selector + ' {');
  assert.notEqual(start, -1, selector);
  return theme.slice(start + selector.length, theme.indexOf('}', start));
};
function methods(module, globals) {
  return vm.runInNewContext('(() => {' + read('public/js/modules/app-' + module + '.js')
    .replace('export default', 'return') + '})()', globals);
}

test('the default image cap applies only until the member chooses a size', () => {
  for (const saved of [null, 'thumbnail', 'full']) {
    const document = makeDocument();
    const picker = document.createElement('div');
    picker.id = 'image-mode-picker';
    document.body.appendChild(picker);
    for (const mode of ['full', 'thumbnail']) {
      const button = document.createElement('button');
      button.setAttribute('data-image-mode', mode);
      picker.appendChild(button);
    }
    let written;
    const localStorage = { getItem: () => saved, setItem(key, value) { assert.equal(key, 'haven-image-mode'); written = value; } };
    methods('appearance', { document, localStorage })._setupImageModePicker();
    assert.equal(document.body.classList.contains('image-mode-full'), saved === 'full');
    assert.equal(document.body.classList.contains('image-mode-thumbnail'), saved === 'thumbnail');
    assert.equal(written, undefined);
    const small = picker.children[1];
    picker.dispatch('click', { target: { closest: () => small } });
    assert.equal(written, 'thumbnail');
    assert.ok(document.body.classList.contains('image-mode-thumbnail'));
    assert.ok(!document.body.classList.contains('image-mode-full'));
  }
  const defaults = /:not\(\.image-mode-full, \.image-mode-thumbnail\) #messages ([^{}]+)\{([^}]+)\}/g;
  const [single, grid] = [...theme.matchAll(defaults)];
  assert.match(single[1], /\.chat-image.*:not\(\.media-grid:not\(\.is-stacked\) \*\)/);
  assert.match(grid[1], /\.media-grid:not\(\.is-stacked\)/);
  for (const rule of [single, grid]) assert.match(rule[2], /width: min\(100%, 34\.375rem\); max-height: 21\.875rem/);
  assert.match(rules('#messages .media-grid:not(.is-stacked)'), /gap: \.25rem/);
});

test('a reaction row keeps native toggle buttons and exposes one labelled picker while reactions are available', () => {
  const reactions = [{ emoji: '🎉', user_id: 1, username: 'me' }, { emoji: '🎉', user_id: 2, username: 'you' }];
  const app = Object.assign(methods('message-content', { t: k => k }), { user: { id: 1 }, _escapeHtml: s => s });
  assert.equal(app._renderReactions(42, [], true), '');
  assert.doesNotMatch(app._renderReactions(42, reactions, false), /reaction-add/);
  const html = app._renderReactions(42, reactions, true);
  assert.match(html, /class="reaction-badge own" data-emoji="🎉".*<span class="reaction-emoji">🎉<\/span> 2<\/button>/);
  assert.equal((html.match(/data-action="react"/g) || []).length, 1);
  assert.match(html, /class="reaction-add" data-action="react" aria-label="msg_toolbar.react"/);
  app._roleMenuHidesReaction = () => true;
  assert.equal(app._renderReactions(42, reactions, true), '');
  assert.match(rules('#messages .reaction-add[hidden], #messages.reactions-locked .reaction-add'), /display: none/);
  assert.match(theme, /:is\(:hover, :focus-within\) \.reaction-add \{ opacity: 1/);
  assert.match(theme, /@media \(pointer: coarse\) \{\s*\.reactions-row :is\(\.reaction-badge, \.reaction-add\) \{ min-height: 2rem/);
});

test('reaction counts expose the selected state and each state has its own hover and focus surface', () => {
  const app = Object.assign(methods('message-content', { t: k => k }), { user: { id: 1 }, _escapeHtml: s => s });
  const html = app._renderReactions(7, [{ emoji: '★', user_id: 1, username: 'me' }, { emoji: '♥', user_id: 2, username: 'you' }], true);
  assert.match(html, /class="reaction-badge own"[^>]*aria-pressed="true"/);
  assert.match(html, /class="reaction-badge"[^>]*aria-pressed="false"/);
  assert.ok(html.lastIndexOf('reaction-add') > html.lastIndexOf('reaction-badge'));
  assert.match(rules('.reactions-row :is(.reaction-badge, .reaction-add)'), /border-radius: var\(--radius\)/);
  assert.match(rules('.reactions-row :is(.reaction-badge, .reaction-add):is(:hover, :focus-visible)'), /background: var\(--bg-hover\)/);
  assert.match(rules('.reactions-row .reaction-badge.own:is(:hover, :focus-visible)'), /background: color-mix\(in srgb, var\(--accent\) 24%/);
});

test('Unicode and custom reactions centre at 24px or 32px with a single 4px gap to the count', () => {
  const app = Object.assign(methods('message-content', { t: k => k }), {
    user: { id: 1 }, _escapeHtml: s => s, customEmojis: [], _findNamedEmoji: name => ({ name, url: '/wave.png' }),
  });
  const html = app._renderReactions(7, ['🎉', ':wave:'].map(emoji => ({ emoji, user_id: 1, username: 'me' })), true);
  assert.match(html, /<span class="reaction-emoji">🎉<\/span> 1<\/button>/);
  assert.match(html, /<span class="reaction-emoji"><img [^>]*class="custom-emoji reaction-custom-emoji"><\/span> 1<\/button>/);
  const base = read('public/css/style-emoji-reactions-threads.css');
  assert.match(base, /\.reaction-badge \{\s*display: inline-flex;\s*align-items: center;/);
  assert.match(base, /\.reaction-custom-emoji \{\s*width: 1em;\s*height: 1em;/);
  assert.match(rules('.reactions-row .reaction-badge'), /gap: \.25rem; line-height: 1;/);
  assert.match(rules('.reactions-row .reaction-emoji'), /display: inline-flex; align-items: center;/);
  assert.match(rules('.reaction-emoji > .reaction-custom-emoji'), /margin: 0/);
  const normal = 'html:where(:not([data-emojisize]), [data-emojisize="normal"]) .reactions-row ';
  assert.match(rules(normal + '.reaction-badge'), /padding: \.125rem \.5rem; font-size: var\(--hb-text-sm\)/);
  assert.match(rules(normal + '.reaction-emoji'), /font-size: var\(--hb-text-md\)/);
  assert.match(rules('#messages .reaction-add > [data-habitat-mark]'), /width: 1rem; height: 1rem;/);
  // The 16px face, two 2px insets and two 1px borders fit inside the smaller target.
  assert.match(rules('.reactions-row :is(.reaction-badge, .reaction-add)'), /min-height: 1\.5rem; border: \.0625rem/);
  assert.match(theme, /@media \(pointer: coarse\) \{\s*\.reactions-row :is\(\.reaction-badge, \.reaction-add\) \{ min-height: 2rem/);
});

test('reaction updates add the picker only to the permitted main-feed copy', () => {
  const rows = [true, false].map(inMain => ({
    closest: () => inMain, matches: () => false,
    querySelector(sel) { return sel === '.reactions-row' ? null : { insertAdjacentHTML: (_, html) => { this.html = html; } }; },
  }));
  const app = Object.assign(methods('message-content', { t: k => k, document: { querySelectorAll: () => rows } }),
    { user: { id: 1 }, _escapeHtml: s => s });
  for (const allowed of [false, true]) {
    app._channelAllowsReactions = () => allowed;
    app._updateMessageReactions(3, [{ emoji: '★', user_id: 2, username: 'other' }]);
    assert.equal(rows[0].html.includes('reaction-add'), allowed);
    assert.doesNotMatch(rows[1].html, /reaction-add/);
  }
});

test('article and video cards share the raised surface and provider stripe in both message bodies', () => {
  assert.match(theme, /--border-color:\s*var\(--border\)/);
  const card = rules(':is(.message-content, .thread-msg-content) > :is(.link-preview--rich, .link-preview--yt)');
  assert.match(card, /padding: 1rem;/);
  assert.match(card, /background: var\(--hb-raise\); border: \.0625rem solid var\(--border\)/);
  assert.match(card, /border-inline-start: \.25rem solid var\(--lp-accent, var\(--border-light\)\)/);
  assert.match(rules('.link-preview .lp-site'), /text-transform: none;.*color: var\(--text-muted\)/);
  assert.match(rules('.link-preview .lp-text'), /color: var\(--text-secondary\)/);
  assert.match(rules('.link-preview .link-preview-title'), /white-space: normal; color: var\(--text-link\)/);
});

test('preview links keep their description plain and underline only the hovered title', () => {
  const link = ':is(#messages, #thread-messages, #dm-pip-messages, .search-result-content) .link-preview .lp-content > a.lp-meta';
  assert.match(rules(link), /text-decoration: none;/);
  assert.match(rules('.link-preview .link-preview-title'), /align-self: flex-start; max-width: 100%/);
  assert.match(rules('.lp-meta .link-preview-title:hover'), /text-decoration: underline/);
  assert.doesNotMatch(theme, /\.lp-meta:(?:hover|is\(:hover)[^{]*\.link-preview-title/);
});

test('social previews use the drawn stat marks and keep the provider player and post link', async () => {
  const document = makeDocument();
  document.body.className = 'embed-size-full';
  const host = document.createElement('div');
  const link = { href: 'https://social.test/post', dataset: {}, closest: () => host };
  const app = Object.assign(methods('link-previews', { document, window: { location: { origin: 'https://chat.test' } },
    CSS: { escape: s => s }, clearTimeout, t: k => k }), {
    _linkPreviewData: async () => ({ author: 'Ari', text: 'The view', video: 'https://social.test/clip.mp4',
      stats: { replies: 0, reposts: 8, likes: 1500, views: 24 } }),
    _embedSize: () => 'full', _escapeHtml: s => s, _mediaIcon: () => '', _loopHtml: () => '',
    _keepPlayingHtml: () => '', _mediaViewHtml: () => '', _applyEmbedSpoiler() {},
  });
  app._fetchLinkPreviews({ querySelectorAll: () => [link] });
  host.firstChild.replaceWith = card => host.replaceChildren(card);
  await new Promise(resolve => setImmediate(resolve));
  const html = host.firstChild.innerHTML;
  assert.match(html, /class="lp-meta" href="https:\/\/social\.test\/post"/);
  assert.match(html, /<video class="lp-video" controls preload="none".*?clip\.mp4/);
  for (const [mark, count] of [['forum', '0'], ['refresh', '8'], ['heart', '1.5K'], ['eye', '24']]) {
    assert.ok(html.includes('data-habitat-mark="' + mark + '"'));
    assert.ok(html.includes('</span> ' + count + '</span>'));
    assert.ok(theme.includes('[data-habitat-mark="' + mark + '"] { --hb-mark-image:'));
  }
});

test('article previews fit the message column, saved media width, and thumbnail beside the text', () => {
  assert.match(rules(':is(.message-content, .thread-msg-content) > .link-preview:not(.media-theater)'), /max-width: min\(100%, var\(--hb-embed-width, 27rem\)\)/);
  assert.match(rules('.embed-size-small .link-preview'), /--hb-embed-width: 22\.5rem/);
  const core = read('public/css/style-profile-servers-modals.css');
  const cap = core.match(/\.embed-size-small \.link-preview--rich \.link-preview-gallery \{ max-width: ([\d.]+rem)/)[1];
  assert.ok(rules('.embed-size-small .link-preview--rich:not(.lp-thumb):has(.lp-media)').includes('calc(' + cap + ' + 2.3125rem)'));
  // Medium keeps the 27rem card and lets the picture fill it.
  assert.match(rules('.embed-size-medium .link-preview--rich:not(.lp-thumb) :is(.lp-media, .lp-video, .link-preview-gallery)'), /max-width: 100%/);
  assert.ok(!theme.includes('calc(21.25rem + 2.3125rem)'));
  assert.match(rules('.lp-thumb:not(.lp-collapsed) .lp-content'), /grid-template-columns: minmax\(0, 1fr\) min\(5rem, 35%\)/);
  assert.match(rules('.link-preview.lp-thumb .lp-media'), /grid-column: 2/);
  assert.match(rules('.link-preview--rich:not(.lp-thumb) .lp-media'), /width: 100%; max-height: var\(--lp-height-cap\)/);
  assert.match(rules('.link-preview--rich:not(.lp-thumb) .lp-media > .lp-image'), /object-fit: contain/);
});

test('file cards in chat, threads and pop-outs keep one download action and its warning or decrypt path', () => {
  const app = Object.assign(methods('message-content', { t: key => key }), {
    _voiceMessageLength: () => null, _escapeHtml: text => text, _decodeHtmlEntities: text => text, _isEmojiOnly: () => false,
  });
  const risky = app._formatContent('[file:setup.exe](/uploads/setup.exe|12 KB)');
  assert.match(risky, /<a href="\/uploads\/setup\.exe"[^>]*class="file-download-link risky-file" download="setup\.exe" data-risky="true"/);
  const encrypted = app._formatContent('e2e-file:' + JSON.stringify({ url: '/uploads/private.bin', name: 'notes.txt', size: 123 }));
  assert.match(encrypted, /data-e2e-url="\/uploads\/private\.bin"/);
  assert.match(encrypted, /<button type="button" class="file-download-link e2e-file-download">/);
  for (const [html, name, size] of [[risky, 'setup.exe', '12 KB'], [encrypted, 'notes.txt', '123 B']]) {
    assert.equal((html.match(/<(?:a|button)\s/g) || []).length, 1);
    assert.ok(html.includes('<span class="file-name">' + name + '</span>'));
    assert.ok(html.includes('<span class="file-size">(' + size + ')</span>'));
    for (const cls of ['file-icon', 'file-download-arrow']) assert.ok(html.includes('class="' + cls + '" aria-hidden="true"'));
  }
  assert.match(rules('.file-attachment:has(> .file-download-link)'), /max-width: 27rem;[^}]*background: var\(--hb-raise\)/);
  assert.match(rules('.file-download-link > .file-size'), /grid-column: 2; grid-row: 2;[^}]*color: var\(--text-muted\)/);
  assert.match(rules('.file-download-link.risky-file > .file-name'), /color: var\(--danger\)/);
  assert.match(rules('.file-download-link > .file-icon'), /var\(--hb-icon-paperclip\)/);
  assert.match(rules('.e2e-file-download'), /var\(--hb-icon-lock\)/);
  assert.match(rules('.voice-message > .e2e-file-download'), /var\(--hb-icon-mic\)/);
  assert.match(rules('.file-download-arrow::before'), /var\(--hb-icon-download\)/);
  assert.match(rules('.file-download-link:is(:hover, :focus-visible) > .file-download-arrow'), /background: var\(--bg-active\)/);
});

test('media headers draw type marks beside the player and keep the decrypted download control', () => {
  assert.match(rules('.file-info > .file-type-icon, .file-attachment[data-e2e-mime] > .file-info::before'), /var\(--hb-icon-camera\)/);
  assert.match(rules('.file-attachment:has(> .file-audio)'), /var\(--hb-icon-music\)/);
  assert.match(rules('.file-attachment.voice-message'), /var\(--hb-icon-mic\)/);
  assert.match(rules('.file-info > .file-download-link::before'), /var\(--hb-icon-download\)/);
  const decrypted = read('public/js/modules/app-platform.js');
  for (const cls of ['file-info', 'file-download-link', 'file-audio', 'file-video']) assert.ok(decrypted.includes("'" + cls + "'"));
});

test('an undecodable audio file keeps its URL, original name and size on the download card', () => {
  const document = makeDocument();
  const box = document.createElement('div');
  box.className = 'file-attachment';
  for (const [cls, label] of [['file-name', 'Recording.ogg'], ['file-size', '12 KB']]) {
    const span = document.createElement('span');
    span.className = cls;
    span.textContent = label;
    box.appendChild(span);
  }
  const audio = document.createElement('audio');
  audio.src = '/uploads/recording.ogg';
  audio.closest = selector => selector === '.file-attachment' ? box : null;
  box.appendChild(audio);
  methods('link-previews', { document, t: key => key })._fallbackToDownload(audio);
  const link = box.firstChild;
  assert.equal(link.className, 'file-download-link');
  assert.equal(link.href, audio.src);
  assert.equal(link.download, 'Recording.ogg');
  assert.equal(link.querySelector('.file-name').textContent, link.download);
  assert.equal(link.querySelector('.file-size').textContent, '12 KB');
  for (const cls of ['file-icon', 'file-download-arrow']) assert.equal(link.querySelector('.' + cls).getAttribute('aria-hidden'), 'true');
});

test('code uses the surrounding text size and long lines scroll inside the block across conversations', () => {
  const body = ':is(.message-content, .thread-msg-content) ';
  assert.match(rules('.code-block :is(pre, code), code.inline-code'), /font-family: var\(--font-mono\)/);
  assert.match(rules(body + '.inline-code'), /font-size: \.875em;.*background: var\(--bg-tertiary\);.*border-radius:/);
  assert.match(rules(body + '.code-block'), /border: \.0625rem solid var\(--border\)/);
  assert.match(read('public/css/style-streams-markdown.css'), /\.code-block pre \{[^}]*overflow-x: auto/);
});

test('short code shares the tools row and a long line gets the full scrolling width', () => {
  assert.match(rules('.code-block'), /display: flex; flex-flow: row-reverse wrap; align-items: flex-start/);
  assert.match(rules('.code-block-tools > :is(.code-block-lang, .code-block-copy)'), /position: static/);
  assert.match(rules('.code-block-tools > .code-block-lang'), /min-width: 0;.*text-overflow: ellipsis/);
  assert.match(rules('[data-haven-page] .code-block > pre'), /flex: none; width: max-content; max-width: 100%; margin-inline-end: auto; padding-inline: 0/);
  assert.match(theme, /\.code-block\.copy-button-shifted \.code-block-tools \{ justify-content: flex-start/);
  assert.match(theme, /\.code-block\.copy-button-shifted \.code-block-tools::before \{ order: 1/);
});

test('translated copy feedback fits the same slot throughout the operation', () => {
  const globals = { t: key => key === 'common.copied' ? 'Kopyalandı' : 'Kopyala' };
  const app = Object.assign(methods('message-content', globals), methods('utilities', globals), methods('context', globals),
    { _escapeHtml: s => s, user: { id: 1 }, channels: [], channelMembers: [] });
  const html = app._formatContent('```js\nconst a = 1\n```');
  assert.match(html, /class="code-block-tools"><span class="code-block-lang">js<\/span><button[^>]*data-copied-label="✓ Kopyalandı"[^>]*aria-label="Kopyala"[^>]*><\/button><\/div><pre>/);
  assert.match(rules('.code-block-copy::before, .code-block-copy::after'), /grid-area: 1 \/ 1/);
  assert.match(rules('.code-block-copy::before'), /content: attr\(data-copied-label\); visibility: hidden/);
});

test('code controls and the embed fold button stay in place for Tab and show at rest on touch', () => {
  const pointerRules = theme.match(/@media \(hover: hover\) and \(pointer: fine\) \{[^]*?\n\}/g)
    .find(group => group.includes('.code-block:not(:hover, :focus-within)'));
  assert.match(pointerRules, /\.code-block:not\(:hover, :focus-within\) > \.code-block-tools,\s*\.link-preview:not\(:hover, :focus-within\) \.lp-collapse \{ opacity: 0; \}/);
  const core = read('public/css/style-emoji-reactions-threads.css');
  const focusLayer = Number(rules('.code-block-tools > .code-block-copy:focus-visible').match(/z-index: (\d+)/)[1]);
  for (const name of ['msg-toolbar', 'thread-msg-toolbar']) {
    const toolbarLayer = Number(core.match(new RegExp('\n\\.' + name + ' \\{[^}]*z-index: (\\d+)'))[1]);
    assert.ok(focusLayer > toolbarLayer, name + ' keeps the focused Copy visible');
  }
  assert.match(theme, /@media \(pointer: coarse\) \{\s*\.code-block-tools > \.code-block-copy \{ min-height: 2rem;/);
});

test('quotes use a four-pixel edge and spoilers conceal nested controls until revealed', () => {
  const body = ':is(.message-content, .thread-msg-content) ';
  const quote = rules(body + '.chat-blockquote');
  assert.match(quote, /font-style: normal; color: inherit; background: none/);
  assert.match(quote, /border-inline-start: \.25rem solid var\(--border-light\)/);
  assert.match(rules('.spoiler:not(.revealed) > :not(.code-block), .spoiler:not(.revealed) .code-block > *'), /visibility: hidden/);
  assert.match(rules(body + '.spoiler.revealed'), /color-mix\(in srgb, var\(--text-primary\) 10%, transparent\)/);
  assert.match(light, /#messages \.spoiler \{ --hb-spoiler-fill: color-mix/);
});

test('uploads and embeds share the translated spoiler label and drawn eye', () => {
  const document = makeDocument();
  const globals = { document, t: key => key };
  const app = Object.assign(methods('message-content', globals), methods('link-previews', globals),
    methods('utilities', globals), methods('context', globals), {
    _lazySrcAttr: s => s, _escapeHtml: s => s,
  });
  const upload = app._formatContent('spoiler-img:/uploads/photo.png');
  assert.match(upload, /<span class="spoiler-media-tag">app\.messages\.spoiler<\/span>/);
  const embed = document.createElement('div');
  app._applyEmbedSpoiler(embed, { closest: () => null });
  assert.equal(embed.children.length, 0);
  app._applyEmbedSpoiler(embed, { closest: selector => selector === '.spoiler' });
  assert.ok(embed.classList.contains('lp-spoiler'));
  assert.equal(embed.firstChild.className, 'spoiler-media-tag');
  assert.equal(embed.firstChild.textContent, 'app.messages.spoiler');
  assert.match(rules('.spoiler-media-tag'), /background: var\(--hb-media-plate\); color: var\(--hb-on-media\)/);
  assert.match(rules('.spoiler-media-tag::before'), /mask: var\(--hb-icon-eye\)/);
});

test('people, roles and channels share a tinted pill with a stronger hover', () => {
  const app = Object.assign(methods('message-content', {}), methods('utilities', {}), methods('context', {}), {
    _escapeHtml: s => s, user: { id: 1, username: 'reader' }, channelMembers: [{ id: 2, username: 'Morgan' }],
    _mentionableRoles: [{ name: 'Hosts', color: '#13685a' }], channels: [{ name: 'general', code: 'ROOM' }],
  });
  const html = app._formatContent('@Morgan @Hosts #general');
  assert.match(html, /class="mention" data-mention-user="2">@Morgan</);
  assert.match(html, /class="mention mention-role" style="--role-color:#13685a">@Hosts</);
  assert.match(html, /class="channel-link" data-channel-code="ROOM">#general</);
  const chip = rules('[data-haven-page="app"] .channel-link,\n[data-haven-page="app"] .mention');
  assert.match(chip, /--hb-mention-ink: var\(--role-color, var\(--accent\)\)/);
  assert.match(chip, /background: color-mix\(in srgb, var\(--hb-mention-ink\) 16%/);
  assert.match(chip, /color: color-mix\(in srgb, var\(--hb-mention-ink\) 45%, var\(--text-primary\)\)/);
  assert.match(rules('[data-haven-page="app"] :is(.mention, .channel-link):hover'), /var\(--hb-mention-ink\) 28%/);
});

test('text links underline only under the pointer or focus, unless the member asks for underlines', () => {
  const link = ':is(#messages, #thread-messages, #dm-pip-messages) :is(.message-content, .thread-msg-content) a:not(.file-download-link, .lp-meta)';
  assert.match(rules(link), /text-decoration: none;/);
  assert.match(rules(link + ':is(:hover, :focus-visible)'), /text-decoration-line: underline/);
  assert.match(read('public/css/style-accessibility.css'), /:root\[data-underline-links="on"\] a\[href\][^{]*\{\s*text-decoration: underline !important/);
});
