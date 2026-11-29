const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('the voice room preview shares the stage surface and gives each face a 40px box at default zoom', () => {
  const theme = read('themes/habitat-grafit.theme.css');
  assert.match(theme, /\[data-habitat-intro="voice"\] \{ background: var\(--hb-stage-surface\); \}/);
  assert.match(theme, /\[data-habitat-room-faces\] \[data-habitat-face\] \{ width: 2\.5rem; height: 2\.5rem; \}/);
});

test('a screen share asks the browser to leave this tab\'s own sound out', () => {
  const voice = read('public/js/voice.js');
  const start = voice.indexOf("displayMediaOptions.monitorTypeSurfaces = 'include';");
  const block = voice.slice(start, voice.indexOf('getDisplayMedia(displayMediaOptions)', start));
  assert.match(block, /getSupportedConstraints\?\.\(\)\.restrictOwnAudio/);
  assert.match(block, /restrictOwnAudio: true/);
  // The raw-audio choice made above is kept, not replaced.
  assert.match(block, /\.\.\.\(displayMediaOptions\.audio === true \? \{\} : displayMediaOptions\.audio\)/);
});

test('solo room copy, stage header tools and voice diagnostics have room at compact widths', () => {
  const { CSS } = require('../plugins/HabitatLayout.plugin.js');
  const theme = read('themes/habitat-grafit.theme.css');
  assert.match(CSS, /padding-bottom: calc\(var\(--hb-alone-bottom\) \+ var\(--hb-alone-height, 6rem\) \+ var\(--hb-stage-gap\)\)/);
  assert.match(CSS, /\[data-habitat-alone\] \{[^}]*max-width: calc\(100% - 2rem\);[^}]*padding: \.75rem 1rem;/);
  assert.match(CSS, /:is\(\[data-habitat-stage-invite\][^{]*fullscreen\]\) \{[^}]*width: 2\.25rem; height: 2\.25rem;/);
  assert.match(theme, /\.voice-panel-header \{ inset-block-start: \.125rem; height: 2\.75rem;/);
  assert.match(theme, /\.voice-bar \{[^}]*padding: \.5rem \.75rem;/);
  assert.match(theme, /\.voice-bar-status-text \{[^}]*line-height: 1\.25rem;/);
  assert.match(theme, /\[data-habitat-call-more\]\[aria-expanded="true"\]:enabled:hover \{[^}]*background-color: var\(--accent\)/);
  assert.match(theme, /\.voice-bar-leave \{ width: 2\.75rem; height: 2\.75rem;/);
  assert.match(theme, /\[data-haven-region="sidebar-footer"\] > \[data-haven-region="voice-controls"\] \{[^}]*padding: 0 \.75rem \.5rem;/);
  assert.match(CSS, /\[data-habitat-connection\] dl \{[^}]*grid-template-columns: minmax\(0, 1fr\) minmax\(0, 1fr\); gap: \.5rem \.75rem;/);
});

test('the account avatar shows one dot while the connection is fine', () => {
  const theme = read('themes/habitat-grafit.theme.css');
  assert.match(theme, /\.user-bar-avatar > #connection-led\.on \{ opacity: 0; \}/);
  assert.doesNotMatch(theme, /#connection-led(?!\.on)[^{]*\{[^}]*(opacity: 0|display: none)/);
});

test('tile menus clear the corner and the nameplate uses compact mute marks', () => {
  const theme = read('themes/habitat-grafit.theme.css');
  assert.match(theme, /\[data-habitat-call-stage\] \.voice-user-menu-btn \{\s*position: absolute; inset: 1\.75rem \.75rem auto auto; width: 2rem; height: 2rem;/);
  assert.match(theme, /\.voice-user-item \.voice-status-icon \{\s*width: var\(--hb-control-mark-sm\); height: var\(--hb-control-mark-sm\); font-size: 0;[^}]+mask: var\(--hb-status-mark, var\(--hb-icon-mic-off\)\)/);
  assert.match(theme, /\.voice-status-icon\.is-deafened \{ --hb-status-mark: var\(--hb-icon-headphones-off\); \}/);
  assert.match(theme, /\.voice-status-icon > :is\(\.haven-glyph, svg\),\s*\[data-habitat-call-stage\] \.voice-status-icon::after \{ display: none; \}/);
  assert.match(theme, /\.voice-user-item \.user-item-name,[^{]+\{[^}]+background: var\(--hb-media-plate\)/);
  assert.match(theme, /\.voice-user-item:not\(\[data-habitat-on-camera\]\) \{[^}]+var\(--hb-face-bg, var\(--accent\)\) 28%/);
  assert.match(theme, /:has\(\[data-habitat-call-photo\]\) \{\s*background: var\(--bg-secondary\)/);
  assert.match(theme, /--hb-ring-speaking: inset 0 0 0 \.125rem var\(--success\);/);
  assert.match(theme, /\.screen-share-tile-label\[data-habitat-live\]::before \{[^}]+float: inline-end/);
  assert.match(theme, /\[data-habitat-dense\] [^{]+\[data-habitat-watch-label\]::after \{[^}]+var\(--hb-icon-play\)/);
  assert.match(theme, /@media \(hover: hover\) and \(pointer: fine\) \{\s*\[data-habitat-call-stage\][^}]+:not\(:hover, :focus-within\)[^}]+opacity: 0/);
});

test('a closed stage frees chat space and enlarged video and header tools use their own surfaces', () => {
  const { CSS } = require('../plugins/HabitatLayout.plugin.js');
  const theme = read('themes/habitat-grafit.theme.css');
  const light = read('themes/habitat-grafit-light.theme.css');
  assert.match(CSS, /\[data-haven-region="message-area"\]:has\(> \[data-habitat-phone-call\]:not\(\[hidden\]\)\) > :is\(#webcam-container, #screen-share-container\) \{\s*position: absolute; visibility: hidden;/);
  assert.match(theme, /\.webcam-tile\[data-habitat-focused\] > video \{ object-fit: contain;/);
  assert.match(CSS, /\.voice-panel-header \{\s*position: absolute; inset: \.375rem var\(--hb-stage-pad\) auto;/);
  assert.match(light, /\.voice-panel-header button:is\([^}]+background: var\(--hb-raise\); color: var\(--text-secondary\); box-shadow: var\(--hb-ring-hairline\)/);
  assert.match(theme, /\.voice-live-dot\[data-habitat-live\]::before \{\s*content: attr\(data-habitat-live\)/);
  assert.match(theme, /\.voice-live-dot\[data-habitat-live\]::after \{[^}]*var\(--hb-icon-eye\)/);
  assert.match(theme, /:is\(#webcam-container, #screen-share-container\) \{ background: var\(--hb-stage-surface\)/);
});

test('a shared video can be resized and audio players keep their own height', () => {
  const plugin = read('plugins/HabitatLayout.plugin.js');
  assert.match(plugin, /_buildMusicResize\(\) \{/);
  assert.match(plugin, /this\._inlineRestores\.push\(\[panel, property,/);
  assert.match(plugin, /\[data-habitat-music-resize\] \{ display: none; \}/);
  assert.match(plugin, /#music-embed-container:has\(iframe\[src\*="youtube-nocookie\.com\/embed\/"\]\) \{\s*height: var\(--hb-music-height, min\(22\.5rem, 56\.25vw\)\); max-height: 70vh;/);
});

test('the phone dock fits the six primary actions and keeps the picture pop-out reachable on touch', () => {
  const theme = read('themes/habitat-grafit.theme.css');
  const phone = theme.slice(theme.indexOf('--hb-phone-call-size:'), theme.indexOf('/* Nothing in this theme loops'));
  assert.match(phone, /clamp\(2\.75rem, calc\(\(100vw - 2\.25rem\) \/ 6\), 3\.25rem\)/);
  assert.match(phone, /@media \(max-width: 360px\)[^}]*\{[^}]*2\.875rem/);
  assert.match(phone, /\[data-habitat-call-bar\] > \.voice-header-btn \{ display: inline-flex !important/);
  assert.match(phone, /\[data-habitat-call-bar\] > :is\(#voice-soundboard-btn, #voice-listen-together-btn, #voice-settings-toggle, \.voice-panel-divider\) \{ display: none/);
  assert.match(phone, /\[data-habitat-call-bar\] > :is\(\.muted, \.voice-panel-leave\) \{\s*background: var\(--danger\)/);
  assert.match(phone, /\.stream-popout-btn \{ display: none/);
  assert.match(phone, /:is\(\.stream-fullscreen-btn, \.stream-minimize-btn, \.stream-close-btn\) \{\s*width: 2\.75rem; height: 2\.75rem/);
});

test('camera and share keep their own marks while they are on', () => {
  const theme = read('themes/habitat-grafit.theme.css');
  assert.match(theme, /:is\(#voice-cam-btn, \[data-habitat-for="voice-cam-btn"\]\) \{ --hb-call-icon: var\(--hb-icon-camera\); \}/);
  assert.match(theme, /:is\(#screen-share-btn, \[data-habitat-for="screen-share-btn"\]\) \{ --hb-call-icon: var\(--hb-icon-screen\); \}/);
});

test('the dock keeps a fixed band below the tiles with no scrim over the pictures', () => {
  const { CSS } = require('../plugins/HabitatLayout.plugin.js');
  assert.doesNotMatch(CSS, /:is\(\.webcam-tile, \.screen-share-tile\):not\([^}]+::after \{[^}]*linear-gradient/);
  assert.match(CSS, /\[data-habitat-call-stage\]:has\(> \[data-habitat-stage-controls\]\) \{\s*--hb-stage-bottom: 5rem;\s*\}/);
  assert.doesNotMatch(CSS, /--hb-dock-clearance/);
  assert.match(CSS, /\[data-habitat-stage-controls\] \{[^}]*inset: auto auto \.75rem 50%/);
  assert.doesNotMatch(CSS.match(/\[data-habitat-stage-controls\] \{[^}]*\}/)[0], /transition/);
  assert.match(CSS, /\[data-habitat-stage-controls\] > button \{[^}]*width: min\(3\.5rem,[^}]*aspect-ratio: 1[^}]*var\(--hb-media-plate\)[^}]*var\(--hb-elev-raised\)/);
  const theme = read('themes/habitat-grafit.theme.css');
  assert.match(theme, /:is\(\[data-habitat-stage-controls\], \[data-haven-region="voice-controls"\]\[data-habitat-call-bar\]\) \{ --hb-mark: 1\.5rem; \}/);
  // Fade only: the dock never slides, and the theme animates its opacity alone.
  assert.match(theme, /\[data-habitat-stage-controls\] \{ transition: opacity var\(--hb-base\) var\(--hb-ease\); \}/);
});

test('the stage keeps stream volume above the name, reveals it to keyboard and touch, and uses readable fullscreen ink', () => {
  const theme = read('themes/habitat-grafit.theme.css');
  const { CSS } = require('../plugins/HabitatLayout.plugin.js');
  assert.match(theme, /\.screen-share-tile:not\(\.is-fullscreen, \.haven-manual-fullscreen\) > \.stream-audio-controls \{\s*inset: auto \.5rem 2\.25rem auto;/);
  assert.match(theme, /\[data-habitat-call-stage\] \.stream-vol-slider \{ width: 6rem;[^}]*accent-color: var\(--accent\)/);
  assert.match(theme, /\.screen-share-tile:focus-within > \.stream-audio-controls \{ opacity: 1;/);
  assert.match(theme, /@media \(hover: none\), \(pointer: coarse\) \{\s*\[data-habitat-call-stage\] \.screen-share-tile > \.stream-audio-controls \{ opacity: 1;/);
  assert.match(CSS, /:is\(:fullscreen, :-webkit-full-screen\) \{\s*height: 100%; background: var\(--hb-media-surface\);/);
  assert.match(CSS, /:is\(\[data-habitat-alone\] > strong, #voice-users > \.surface-state\) \{ color: var\(--hb-on-media\);/);
});

test('member groups are set apart by space, with no rule after or above the label', () => {
  const theme = read('themes/habitat-grafit.theme.css');
  assert.doesNotMatch(theme, /\.user-group-label::after/);
  assert.match(theme, /\.user-group-label\.offline-label \{\s*border-top: 0; padding-top: 0;/);
});

test('server menu rows use characters the glyph plugin draws, and the chevron sits on the name line', () => {
  const plugin = read('plugins/HabitatLayout.plugin.js');
  const glyphs = read('plugins/HavenGlyphs.plugin.js');
  assert.match(plugin, /_menuAction\(menu, 'permissions', '🛡️'/);
  assert.match(plugin, /_menuAction\(menu, 'createChannel', '➕'/);
  assert.ok(glyphs.includes("'\\ud83d\\udee1\\ufe0f': ['fa-shield-halved']"));
  assert.ok(glyphs.includes("'\\u2795': ['fa-plus']"));
  assert.match(plugin, /\[data-habitat-menu-button\] \{\s*position: absolute; inset: 0; width: 100%; height: 100%; justify-content: end; align-items: end;/);
});

test('the sound tile hide mark is drawn, and native controls take the accent', () => {
  const theme = read('themes/habitat-grafit.theme.css');
  assert.match(theme, /\.sb-hide-btn::before \{[^}]*mask: var\(--hb-icon-eye-off\)/);
  assert.match(theme, /input\[type="checkbox"\], input\[type="radio"\], input\[type="range"\], progress\) \{ accent-color: var\(--accent\); \}/);
});

test('the profile card gives the main action its own row and keeps every label inside its box', () => {
  const theme = read('themes/habitat-grafit.theme.css');
  assert.match(theme, /\.profile-popup-actions \{\s*display: flex; flex-wrap: wrap; gap: \.5rem;/);
  assert.match(theme, /\.profile-popup-action-btn\.profile-dm-btn \{\s*flex: 1 0 100%;[^}]*overflow-wrap: anywhere;/);
  assert.match(theme, /#profile-popup-edit-btn \{\s*flex: 1 0 100%;[^}]*font-size: var\(--hb-text-sm\);/);
  assert.match(theme, /\[data-habitat-voice-tools\] button \{\s*width: auto; min-width: 0;[^}]*white-space: nowrap;/);
  // A role chip is neutral with its colour in the dot, so a green role is not green on green.
  assert.match(theme, /\.profile-popup-role \{\s*gap: \.5rem;[^}]*background: var\(--bg-tertiary\);[^}]*-webkit-text-fill-color: var\(--text-primary\);/);
  assert.match(theme, /\[data-habitat-profile-action="call"\]::before \{[^}]*mask: var\(--hb-icon-call\)/);
  assert.match(theme, /:not\(\.profile-dm-btn\):has\(> \.haven-glyph\) \{\s*flex: none; width: 2\.75rem; min-height: 2\.75rem;/);
  assert.match(theme, /\[data-habitat-profile-action="video"\]::before \{[^}]*mask: var\(--hb-icon-camera\)/);
  // The volume action left the card: volume and Mute live on a card opened from the call.
  assert.doesNotMatch(theme, /data-habitat-profile-action="volume"/);
  // Call, Video call and More are round buttons at the end of the avatar's line.
  assert.match(theme, /\[data-habitat-profile-quick\] \{\s*--hb-quick-size: 2rem;[^}]*margin-block: calc\(var\(--hb-quick-size\) \* -1\) 0;/);
  assert.match(theme, /\[data-habitat-profile-quick\] > \.profile-popup-action-btn:not\(\.profile-dm-btn\) \{[^}]*width: var\(--hb-quick-size\); height: var\(--hb-quick-size\);[^}]*border-radius: 50%;/);
  assert.match(theme, /@media \(pointer: coarse\) \{[^@]*\[data-habitat-profile-quick\] \{\s*--hb-quick-size: 2\.75rem;/);
  assert.match(theme, /--hb-icon-call: url\(/);
});

test('the Call tooltip does not repeat the telephone emoji', () => {
  const plugin = read('plugins/HabitatLayout.plugin.js');
  assert.match(plugin, /const voiceLabel = window\.t\('calls\.start'\)\.replace\(\/\^\\p\{Extended_Pictographic\}\\uFE0F\?\\s\*\/u, ''\)/);
});

test('your own invisible row is grouped where everyone else sees it', () => {
  const users = read('public/js/modules/app-users.js');
  const render = users.slice(users.indexOf('_renderOnlineUsers(users) {'), users.indexOf('_renderUserItem(u) {'));
  assert.match(render, /let group = state === 'offline' \|\| state === 'invisible' \? offline : online/);
  assert.doesNotMatch(render, /online: false/, 'grouping must preserve the real connection state');
});

test('a picture frame keeps to the avatar everywhere, so every face is the same size', () => {
  const theme = read('themes/habitat-grafit.theme.css');
  assert.match(theme, /\[data-haven-page="app"\] \.avatar-circle ~ \.pfp-border \{ clip-path: circle\(50%\); \}/);
  assert.doesNotMatch(theme, /circle\(62\.5%\)|inset\(-12\.5%/);
  // Every avatar is a circle, so no other outline is left for a frame to follow.
  assert.doesNotMatch(theme, /\.avatar-(squircle|rounded|square|hex|diamond) ~ \.pfp-border/);
});

test('pop out has its own mark, unlike full screen', () => {
  const icons = read('scripts/habitat-icons.js');
  const theme = read('themes/habitat-grafit.theme.css');
  assert.match(icons, /'fa-up-right-and-down-left-from-center': 'popout'/);
  assert.match(theme, /\.haven-glyph\.fa-up-right-and-down-left-from-center::before \{ --hb-icon: var\(--hb-icon-popout\); \}/);
  assert.notEqual(theme.match(/--hb-icon-popout: ([^;]+);/)[1], theme.match(/--hb-icon-expand: ([^;]+);/)[1]);
});

test('Safari is told it cannot share sound instead of being sent to a picker switch', () => {
  const src = read('public/js/modules/app-screen-webcam.js');
  assert.match(src, /t\(safari \? 'voice\.screen_share_started_no_audio_safari' : 'voice\.screen_share_started_no_audio'\)/);
  assert.ok(JSON.parse(read('public/locales/en.json')).voice.screen_share_started_no_audio_safari);
});

test('channel list Add stays visible in phone drawers and hides on larger hover-capable screens', () => {
  const theme = read('themes/habitat-grafit.theme.css');
  assert.match(theme, /@media \(min-width: 769px\) and \(hover: hover\) \{\s*\[data-haven-page="app"\] #channels-toggle:not\(:hover, :focus-within\) \[data-habitat-add-button\]/);
  // On touch only the create button stays; Invite and channel functions live in the row's menu.
  assert.match(theme, /@media \(hover: none\), \(max-width: 768px\) \{\s*\[data-habitat-row-action="plus"\] \{ position: static; opacity: 1; pointer-events: auto; \}/);
});

test('joining while deafened tells the room, and group headings drop browser margins', () => {
  assert.match(read('public/js/voice.js'), /if \(resume \|\| this\.isDeafened\) \{\s*try \{ this\.socket\.emit\('voice-deafen-state', \{ code: channelCode, deafened: this\.isDeafened \}\)/);
  assert.match(read('public/css/style.css'), /:where\(h6\.user-group-label\) \{ margin: 0; font-size: inherit; \}/);
});

test('the unread bar dismisses only this channel and the reply band skips your own replies', () => {
  const plugin = read('plugins/HabitatLayout.plugin.js');
  const dismiss = plugin.match(/const dismiss = \(\) => \{[^}]*data-opening-unread[^}]*\}/);
  assert.ok(dismiss);
  assert.doesNotMatch(dismiss[0], /_markAllRead/);
  assert.match(plugin, /this\._on\(read, 'click', dismiss\);/);
  assert.match(plugin, /messages\.scrollHeight <= messages\.clientHeight \+ 1 && !manual\(\)/);
  assert.match(read('public/js/modules/app-message-content.js'), /replyCtx\.user_id === this\.user\.id && authorId !== this\.user\.id/);
  assert.match(read('public/js/modules/app-messages.js'), /this\._renderReplyBanner\(msg\.replyContext, msg\.user_id, el\)/);
});

test('the add-reaction button and the composer placeholder hold up outside Grafit and across languages', () => {
  assert.match(read('public/css/style.css'), /:where\(button\.reaction-add\) \{[^}]*background: transparent;/);
  assert.match(read('public/js/modules/app-channels.js'), /document\.addEventListener\('haven:localechange', \(\) => \{\s*const current/);
  assert.match(read('public/js/modules/app-appearance.js'), /const fallback = document\.documentElement\?\.hasAttribute\('data-habitat-layout'\) \? '' : 'thumbnail';/);
});

test('Grafit paints the room canvas and anchors the solo invite to the first tile', () => {
  const theme = read('themes/habitat-grafit.theme.css');
  assert.match(theme, /--hb-media-canvas: var\(--bg-tertiary\)/);
  assert.match(theme, /\[data-habitat-intro="voice"\],\s*[^{}]+> \[data-habitat-call-stage\],\s*[^{}]+:is\(:fullscreen, :-webkit-full-screen\) \{\s*background: var\(--hb-media-canvas\)/);
  assert.match(theme, /\[aria-pressed="true"\] ~ #voice-active-indicator \{ display: none !important;/);
  assert.match(theme, /:has\(\[data-habitat-call-view\]\[aria-pressed="true"\]\):has\(\[data-habitat-voice-title\]\) \[data-habitat-room-members\] \{\s*display: inline-flex;/);
  assert.match(theme, /\[data-habitat-alone\]:not\(\[hidden\]\) \{\s*grid-area: 1 \/ 1 \/ 2 \/ -1; inset: calc\(100% \+ var\(--hb-stage-gap\)\) 0 auto;/);
});

test('joining without a usable microphone offers voice settings only for an unexpected fallback', async t => {
  const { _joinVoice } = (await import('../public/js/modules/app-voice.js')).default;
  let preference, clicks = [], notices = [];
  const control = name => ({ click() { clicks.push(name); } });
  for (const [key, value] of Object.entries({
    t: key => key, localStorage: { getItem: () => preference },
    document: { getElementById: control, querySelector: control }
  })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => previous ? Object.defineProperty(globalThis, key, previous) : delete globalThis[key]);
  }
  const app = {
    channels: [], currentChannel: 'room', user: { id: 1, isAdmin: true }, voiceCounts: {}, voiceChannelUsers: {},
    voice: { join: async () => true }, socket: { emit() {} }, notifications: { playDirect() {} },
    _renderVoiceUsers() {}, _updateChannelVoiceIndicators() {}, _updateVoiceButtons() {}, _syncMuteDeafenButtons() {},
    _updateVoiceStatus() {}, _updateVoiceBar() {}, _showToast(...args) { notices.push(args); }
  };
  for (const [listener, choice, warning] of [[false, null, false], [true, '1', false], [true, null, true]]) {
    app.voice.isListenerOnly = listener;
    preference = choice;
    await _joinVoice.call(app);
    const [message, type, action] = notices.pop();
    assert.equal(type, warning ? 'warning' : 'success');
    if (warning) {
      assert.match(message, /voice\.mic_error/);
      action.onClick();
      assert.deepEqual(clicks, ['open-settings-btn', '.sp-cat[data-sp="voice"]']);
    } else assert.equal(action, undefined);
  }
});
