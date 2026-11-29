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

test('the account avatar shows one dot while the connection is fine', () => {
  const theme = read('themes/habitat-grafit.theme.css');
  assert.match(theme, /\.user-bar-avatar > #connection-led\.on \{ opacity: 0; \}/);
  assert.doesNotMatch(theme, /#connection-led(?!\.on)[^{]*\{[^}]*(opacity: 0|display: none)/);
});

test('tile menus clear the corner and the nameplate uses compact mute marks', () => {
  const theme = read('themes/habitat-grafit.theme.css');
  assert.match(theme, /\[data-habitat-call-stage\] \.voice-user-menu-btn \{\s*position: absolute; inset: 1\.75rem \.75rem auto auto; width: 2rem; height: 2rem;/);
  assert.match(theme, /\.voice-user-item \.voice-status-icon \{\s*width: var\(--hb-control-mark-sm\); height: var\(--hb-control-mark-sm\); font-size: 0;[^}]+mask: var\(--hb-status-mark, var\(--hb-icon-mic-off\)\)/);
  assert.match(theme, /\.voice-status-icon\.is-deafened \{ --hb-status-mark: var\(--hb-icon-voice-off\); \}/);
  assert.match(theme, /\.voice-status-icon > :is\(\.haven-glyph, svg\),\s*\[data-habitat-call-stage\] \.voice-status-icon::after \{ display: none; \}/);
  assert.match(theme, /\.voice-user-item \.user-item-name,[^{]+\{[^}]+background: var\(--hb-media-plate\)/);
  assert.match(theme, /\.voice-user-item:not\(\[data-habitat-on-camera\]\) \{[^}]+var\(--hb-face-bg, var\(--accent\)\) 28%/);
  assert.match(theme, /:has\(\[data-habitat-call-photo\]\) \{\s*background: var\(--bg-secondary\)/);
  assert.match(theme, /--hb-ring-speaking: inset 0 0 0 \.125rem var\(--led-on\);/);
  assert.match(theme, /\.screen-share-tile-label\[data-habitat-live\]::before \{[^}]+float: inline-end/);
  assert.match(theme, /\[data-habitat-dense\] [^{]+\[data-habitat-watch-label\]::after \{[^}]+var\(--hb-icon-play\)/);
  assert.match(theme, /@media \(hover: hover\) and \(pointer: fine\) \{\s*\[data-habitat-call-stage\][^}]+:not\(:hover, :focus-within\)[^}]+opacity: 0/);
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
  assert.match(phone, /@media \(max-width: 768px\) and \(pointer: coarse\)[^{]*\{[^}]*\.stream-popout-btn \{\s*width: 2\.75rem; height: 2\.75rem/);
});

test('camera and share keep their own marks while they are on', () => {
  const theme = read('themes/habitat-grafit.theme.css');
  assert.match(theme, /:is\(#voice-cam-btn, \[data-habitat-for="voice-cam-btn"\]\) \{ --hb-call-icon: var\(--hb-icon-camera\); \}/);
  assert.match(theme, /:is\(#screen-share-btn, \[data-habitat-for="screen-share-btn"\]\) \{ --hb-call-icon: var\(--hb-icon-screen\); \}/);
});

test('the floating dock uses the same idle state as its scrim and clears an open strip', () => {
  const { CSS } = require('../plugins/HabitatLayout.plugin.js');
  assert.match(CSS, /\[data-habitat-stage-controls\]\)\:\:after \{[^}]*linear-gradient\([^}]*opacity: var\(--hb-dock-opacity, 0\)/);
  assert.match(CSS, /\[data-habitat-stage-controls\] \{[^}]*inset:[^;]*var\(--hb-strip-space\)[^}]*gap: \.75rem[^}]*opacity: var\(--hb-dock-opacity, 0\)/);
  assert.match(CSS, /\[data-habitat-focus\]:not\(\[data-habitat-strip-collapsed\]\) \{\s*--hb-strip-space:[^;]*--hb-tile-h/);
  assert.match(CSS, /\[data-habitat-stage-controls\] > button \{[^}]*width: min\(3\.5rem,[^}]*aspect-ratio: 1[^}]*var\(--hb-media-plate\)[^}]*var\(--hb-elev-raised\)/);
  assert.match(read('themes/habitat-grafit.theme.css'), /:is\(\[data-habitat-stage-controls\], \[data-haven-region="voice-controls"\]\[data-habitat-call-bar\]\) \{ --hb-mark: 1\.5rem; \}/);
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
  assert.match(theme, /--hb-icon-call: url\(/);
});

test('the Call tooltip does not repeat the telephone emoji', () => {
  const plugin = read('plugins/HabitatLayout.plugin.js');
  assert.match(plugin, /add\('call', window\.t\('calls\.start'\)\.replace\(\/\^\\p\{Extended_Pictographic\}\\uFE0F\?\\s\*\/u, ''\)/);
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
  assert.match(theme, /\.avatar-squircle ~ \.pfp-border \{ clip-path: inset\(0 round 28%\); \}/);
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
  assert.doesNotMatch(plugin, /_markAllRead\(\)\);/);
  assert.match(plugin, /this\._on\(read, 'click', dismiss\);/);
  assert.match(plugin, /\|\| messages\.scrollHeight <= messages\.clientHeight \+ 1;/);
  assert.match(read('public/js/modules/app-message-content.js'), /replyCtx\.user_id === this\.user\.id && authorId !== this\.user\.id/);
  assert.match(read('public/js/modules/app-messages.js'), /this\._renderReplyBanner\(msg\.replyContext, msg\.user_id, el\)/);
});

test('the add-reaction button and the composer placeholder hold up outside Grafit and across languages', () => {
  assert.match(read('public/css/style.css'), /:where\(button\.reaction-add\) \{[^}]*background: transparent;/);
  assert.match(read('public/js/modules/app-channels.js'), /document\.addEventListener\('haven:localechange', \(\) => \{\s*const current/);
  assert.match(read('public/js/modules/app-appearance.js'), /const fallback = document\.documentElement\?\.hasAttribute\('data-habitat-layout'\) \? '' : 'thumbnail';/);
});
