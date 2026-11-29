'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { colorSchemeFor } = require('../public/js/theme-compat');
const { contrast, rgb } = require('./fixtures/colorContrast');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const base = read('themes/habitat-grafit.theme.css');
const light = read('themes/habitat-grafit-light.theme.css');
const stripCommentsAndImport = css => css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^@import[^;]+;/m, '');
function roots(css) {
  return [...stripCommentsAndImport(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(match => match[1].trim() === ':root').map(match => match[2]);
}
function declarations(body) {
  return [...body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map(match => [match[1], match[2].trim()]);
}
const entries = declarations(roots(light)[0]);
const tokens = Object.fromEntries(entries);
const color = name => tokens['--' + name];
const media = new Set(['--hb-dark-rail', '--hb-scrim', '--hb-media-surface', '--hb-media-plate', '--hb-media-plate-hover',
  '--hb-on-media', '--hb-on-media-fill']);

function check(fg, bg, minimum, label) {
  const ratio = contrast(fg, bg);
  assert.ok(ratio >= minimum, `${label}: ${ratio.toFixed(2)}:1, needs ${minimum}:1`);
}
function pair(fg, bg, minimum) {
  check(color(fg), color(bg), minimum, fg + ' on ' + bg);
}
function mix(a, fraction, b) {
  const from = Array.isArray(a) ? a : rgb(a);
  const to = Array.isArray(b) ? b : rgb(b);
  return from.map((c, i) => Math.round(c * fraction + to[i] * (1 - fraction)));
}
function fraction(css, rule) {
  const body = css.match(rule)?.[1];
  assert.ok(body, String(rule));
  return Number(body.match(/color-mix\(in srgb, [^;]*? (\d+)%/)[1]) / 100;
}

test('the jump labels stay legible above the composer in Grafit Light', () => {
  for (const rule of [/#jump-to-bottom\[data-habitat-present\] \{([^}]+)/, /#jump-to-bottom\[data-habitat-present\]:hover \{([^}]+)/]) {
    check(color('text-primary'), mix(color('accent'), fraction(base, rule), color('bg-secondary')), 4.5, 'jump to present');
  }
});

test('one light root covers every shared colour, including later additions to Grafit', () => {
  assert.equal(roots(light).length, 1);
  assert.equal(entries.length, Object.keys(tokens).length, 'a light token was declared twice');
  for (const root of roots(base)) {
    for (const [name, value] of declarations(root)) {
      if (media.has(name) || /^--hb-(?:icon-|badge-|face)/.test(name)) continue;
      if (/#[\da-f]{3,8}\b|rgba?\(/i.test(value)) assert.ok(tokens[name], name + ' needs a light value');
    }
  }
  for (const name of media) assert.doesNotMatch(light, new RegExp(name + '\\s*:'));
  assert.equal(color('border-color'), 'var(--border)');
  assert.equal(color('bg-card'), color('bg-primary'));
  assert.equal(colorSchemeFor(color('bg-primary')), 'light');
  assert.equal(read('public/js/theme-init.js').match(/'habitat-grafit-light\.theme\.css':\s*'(#[a-f0-9]+)'/)[1],
    color('bg-primary'));
  pair('bg-primary', 'bg-secondary', 1.08);
  pair('bg-secondary', 'hb-rail', 1.15);
  pair('hb-rail', 'hb-rail-hover', 1.10);
});

const surfaces = ['bg-primary', 'bg-secondary', 'bg-tertiary', 'bg-hover', 'bg-active', 'bg-input',
  'bg-card', 'hb-rail', 'hb-rail-hover'];
for (const fg of ['text-primary', 'text-secondary', 'text-muted', 'text-link', 'accent', 'accent-hover',
  'success', 'danger', 'warning']) {
  test(fg + ' has sufficient contrast across the light palette', () => {
    for (const bg of surfaces) pair(fg, bg, 4.5);
  });
}

test('filled controls, presence marks and the skyline keep their foregrounds legible', () => {
  for (const fill of ['accent', 'danger', 'warning', 'success']) pair(fill + '-text', fill, 4.5);
  pair('accent-text', 'accent-hover', 4.5);
  for (const bg of surfaces) pair('led-on', bg, 3);
  for (const bg of [...surfaces, 'hb-rail-active']) pair('led-off', bg, 3);
  for (const ink of ['text-primary', 'text-secondary', 'text-muted', 'warning']) pair(ink, 'hb-rail-active', 4.5);
  pair('text-primary', 'hb-sky', 4.5);
  pair('text-primary', 'hb-near-ridge', 4.5);
  pair('text-secondary', 'hb-near-ridge', 3);
});

test('offline status text remains readable on both member-row surfaces in each palette', () => {
  for (const palette of [Object.fromEntries(declarations(roots(base)[0])), tokens]) {
    const background = palette['--bg-secondary'];
    for (const [suffix, surface] of [['', background], [':hover', palette['--bg-hover']]]) {
      const prefix = '[data-haven-region="member-list"] .user-item.offline' + suffix + ' { opacity: ';
      const opacity = parseFloat(base.split(prefix)[1]);
      assert.ok(opacity > 0 && opacity < 1);
      check(mix(palette['--text-muted'], opacity, background), mix(surface, opacity, background), 4.5, 'offline' + suffix);
    }
  }
});

const darkPalette = Object.fromEntries(declarations(roots(base)[0]));
const palettes = [{ ...darkPalette, '--hb-rail': darkPalette['--hb-dark-rail'] }, { ...darkPalette, ...tokens }];

test('toasts keep centred 16px marks, readable status colours and room for a wrapped label in both palettes', () => {
  const core = read('public/css/style-profile-servers-modals.css');
  assert.match(core, /\.toast \{[^}]*display: flex;[^}]*align-items: center;/);
  assert.match(core, /translate: 0 var\(--toast-enter-y, -\.25rem\)/);
  assert.match(base, /html\[data-habitat-layout="compact"\] body\[data-haven-page="app"\] #toast-container \{\s*--toast-enter-y: \.25rem;/);
  assert.match(base, /#toast-container \{ width: min\(26rem, calc\(100% - 1\.5rem\)\)/);
  assert.match(base, /#toast-container \.toast \{[^}]*max-width: 100%;[^}]*padding: \.5rem \.75rem;[^}]*background: var\(--hb-dark-rail\)/);
  assert.match(base, /#toast-container \.toast::before \{[^}]*width: 1rem; height: 1rem;/);
  assert.match(base, /#toast-container \.toast-dismiss \{[^}]*place-items: center;[^}]*gap: 0;/);
  assert.match(base, /#toast-container \.toast-dismiss > span \{ width: 1rem; height: 1rem;/);
  assert.match(base, /@media \(pointer: coarse\) \{[^@]*?#toast-container \.toast-dismiss \{ width: 2\.75rem; height: 2\.75rem;/);
  assert.doesNotMatch(light, /\.toast\.(error|info)\s*[,\{]/);
  const tintFraction = fraction(base, /#toast-container \.toast::before \{([^}]+)/);
  for (const palette of palettes) {
    const white = palette['--hb-on-media'].replace(/^#fff$/, '#ffffff');
    const surface = palette['--hb-dark-rail'];
    assert.equal(darkPalette['--hb-rail'], 'var(--hb-dark-rail)');
    check(white, surface, 4.5, 'toast label');
    for (const tint of ['accent', 'success', 'warning', 'danger']) {
      check(mix(palette['--' + tint], tintFraction, white), surface, 3, 'toast ' + tint + ' mark');
    }
  }
});

test('gallery labels, sheet tools, unread counts and refusal notices keep readable ink in both palettes', () => {
  assert.match(base, /#theme-selector \.tp-count \{ opacity: 1; \}/);
  const refusalTint = fraction(base, /\.habitat-send-refused:not\(\[hidden\]\) \{([^}]+)/);
  for (const p of palettes) {
    check(p['--text-muted'], p['--bg-tertiary'], 4.5, 'gallery section count');
    check(mix(p['--text-primary'], .75, p['--bg-card']), p['--bg-card'], 4.5, 'gallery author');
    check(p['--text-primary'], p['--bg-active'], 4.5, 'sheet tools and choices');
    check(p['--text-secondary'], p['--hb-settings-page'], 4.5, 'admin description');
    check(p['--accent-text'], p['--accent'], 4.5, 'unread banner');
    check(p['--text-primary'], mix(p['--danger'], refusalTint, p['--bg-primary']), 4.5, 'send refusal');
  }
});

test('the one-pixel field and composer focus line clears 3:1 in both palettes', () => {
  assert.match(base, /#message-input-area \{ background: var\(--bg-input\); \}/);
  for (const palette of palettes) {
    assert.equal(palette['--hb-field-focus'], 'var(--accent)');
    for (const surface of ['--bg-input', '--bg-primary', '--bg-card']) {
      check(palette['--accent'], palette[surface], 3, 'field focus on ' + surface);
    }
  }
});

test('muting a channel preserves text contrast at rest, on hover and when selected', () => {
  for (const selector of ['', ' .channel-name']) {
    assert.ok(base.includes('#channel-list .channel-item[data-muted]' + selector + ' { opacity: 1; }'));
  }
  for (const palette of palettes) {
    for (const [ink, surface] of [['--text-muted', '--bg-secondary'], ['--text-secondary', '--bg-hover'], ['--text-primary', '--bg-active']]) {
      check(palette[ink], palette[surface], 4.5, 'muted channel on ' + surface);
    }
  }
});

function hasLightStyle(selector, declaration) {
  const rules = stripCommentsAndImport(light).matchAll(/([^{}]+)\{([^{}]*)\}/g);
  assert.ok([...rules].some(rule => rule[1].includes(selector) && rule[2].includes(declaration)),
    selector + ' needs ' + declaration);
}

test('Haven’s alternate colour names resolve to the Light palette on wizard and admin controls', () => {
  for (const [name, source] of [['accent-color', 'accent'], ['bg-floating', 'bg-tertiary'],
    ['text-dim', 'text-muted'], ['green', 'success'], ['error', 'danger']]) {
    assert.equal(color(name), 'var(--' + source + ')');
  }
  assert.deepEqual(color('accent-rgb').split(',').map(Number), rgb(color('accent')));
  const wizard = read('public/css/style-profile-servers-modals.css');
  assert.match(wizard, /\.wizard-indicator\.done \{[^}]*background: var\(--green,/);
  const warning = read('public/css/style-presence-connections.css');
  assert.match(warning, /\.risky-download-confirm \{[^}]*background: var\(--error,/);
  hasLightStyle('.risky-download-modal', 'box-shadow: var(--hb-elev-dialog)');
  pair('success-text', 'success', 4.5);
  pair('danger-text', 'danger', 4.5);
  pair('danger', 'bg-secondary', 4.5);
});

test('fields, switch tracks and scroll thumbs have a visible edge on both sides', () => {
  for (const selector of ['input, select, textarea', '.plugin-toggle-slider', '.forum-state-switch', '#search-container',
    '[data-habitat-jump]', '[data-habitat-dialog] [role="radio"]', '.settings-close-btn',
    '.toast-action-btn', '[data-habitat-music-resize]']) {
    hasLightStyle(selector, '--border: var(--hb-control-edge)');
    hasLightStyle(selector, '--border-light: var(--hb-control-edge)');
  }
  assert.match(light, /\[data-habitat-music-resize\]\):not\(:where\(\.has-profile-theme \*\)\)/);
  for (const list of ['#channel-list', '#dm-list', '#online-users', '#thread-messages', '#settings-modal .sp-body']) {
    hasLightStyle(list, 'scrollbar-color: var(--hb-control-edge) transparent');
  }
  hasLightStyle('#messages::-webkit-scrollbar-thumb', 'background-color: var(--hb-control-edge)');
  for (const bg of [...surfaces, 'hb-rail-active']) pair('hb-control-edge', bg, 3);
  assert.match(read('public/css/style-settings.css'), /\.plugin-toggle input:checked \+ \.plugin-toggle-slider \{\s*background: var\(--accent\)/);
  for (const control of ['.plugin-toggle input:checked:focus-visible', '.forum-state-switch input:checked:focus-visible',
    ':not(.backup-include):checked:focus-visible']) hasLightStyle(control, 'outline-color: var(--accent-text) !important');
  pair('accent-text', 'accent', 3);
});

test('composer, header search and phone draft pill draw their edges on the field itself', () => {
  const edge = 'outline: .0625rem solid var(--hb-control-edge)';
  hasLightStyle('#message-input-area:where(:not(:focus-within', edge);
  hasLightStyle('#thread-panel .thread-input-area', edge);
  hasLightStyle('#message-input-area:focus-within', 'outline-offset: -.1875rem');
  assert.match(light, /@media \(min-width: 769px\) \{\s*\[data-habitat-header-search\]:has\(> #search-container\[style\*="none"\]\)/);
  hasLightStyle('[data-habitat-header-search]:has', edge);
  assert.match(light, /@media \(max-width: 768px\) \{\s*html\[data-habitat-layout="compact"\] #message-input-area \{ outline: none/);
  hasLightStyle('#message-input-area:not(:has(> [data-blocked]))::before', edge);
  hasLightStyle('#message-input-area:has(> textarea:focus)::before', 'outline-color: var(--hb-field-focus)');
  pair('accent', 'bg-input', 3);
});

test('sliders on paper keep a visible track in both engines and the player retains its filled portion', () => {
  const native = read('public/css/style-themes-win95-light.css');
  for (const pseudo of ['::-webkit-slider-runnable-track', '::-moz-range-track']) {
    const rule = native.split('input[type="range"]:not(.rgb-slider)' + pseudo + ' {')[1].split('}')[0];
    assert.match(rule, /background: var\(--track-bg,/);
    assert.match(rule, /border: var\(--track-border,/);
    hasLightStyle('.slider-sm.rgb-slider' + pseudo, 'border-color: var(--hb-control-edge)');
  }
  const paper = 'input[type="range"]:not(:where(.stream-audio-controls *, .fullscreen-stream-cell-volume, .has-profile-theme *))';
  hasLightStyle(paper, '--track-bg: var(--bg-active)');
  hasLightStyle(paper, '--track-border: .0625rem solid var(--hb-control-edge)');
  hasLightStyle('.lp-volume input[type="range"]', 'var(--accent) var(--fill), var(--bg-active) var(--fill)');
  pair('accent', 'bg-active', 3);
  pair('hb-control-edge', 'bg-active', 3);
});

test('presence marks keep their state on paper and on a hovered status choice', () => {
  hasLightStyle('.habitat-presence-dot, #user-status-dot):not(:where(.has-profile-theme *))', '--hb-presence-ink: var(--led-on)');
  hasLightStyle('.habitat-presence-dot, #user-status-dot):not(:where(.has-profile-theme *))', '--hb-presence-offline: var(--led-off)');
  for (const face of ['bg-secondary', 'bg-hover', 'bg-active']) pair('led-on', face, 3);
  assert.equal(color('hb-presence-away'), '#b7791f');
  pair('hb-presence-away', 'bg-secondary', 3);
  assert.notEqual(color('hb-presence-away'), color('warning'));
  hasLightStyle('.status-option[data-status="online"] > .user-dot', 'background: var(--led-on)');
  hasLightStyle('.status-option:is(:hover, :focus-visible) > .user-dot', 'outline: .0625rem solid var(--accent-text)');
  pair('accent-text', 'accent', 3);
  hasLightStyle('.music-activity-hint', 'opacity: 1');
  pair('text-muted', 'bg-tertiary', 4.5);
});

test('lightbox, gallery and queued-file keyboard focus stays inside the dark media controls', () => {
  for (const selector of ['.image-lightbox :is(.lightbox-bar button', '.media-grid-item .media-grid-jump',
    '#image-queue-bar :is(.image-queue-remove, .image-queue-spoiler)']) {
    hasLightStyle(selector, 'outline-color: var(--hb-on-media) !important');
    hasLightStyle(selector, 'outline-offset: -.1875rem !important');
  }
  const [r, g, b, alpha] = darkPalette['--hb-media-plate'].match(/[\d.]+/g).map(Number);
  check('#ffffff', mix([r, g, b], alpha, '#ffffff'), 3, 'media focus over white');
});

test('Welcome and the top of history remain legible under each photographic header mode', () => {
  const overlay = light.match(/\.main\.has-banner:is\(\.banner-mode-shaded, \.banner-mode-minimal, \.banner-mode-transparent\)\s*> :is\(\[data-haven-region="message-area"\], \[data-haven-region="welcome"\]\) \{([^}]+)/);
  assert.ok(overlay);
  const wash = fraction(overlay[1], /(background-color:[^;]+)/);
  const photo = Number(read('public/css/style-admin-panels.css').match(/\.server-banner-img \{[^}]*opacity: ([.\d]+)/)[1]);
  const paper = color('bg-primary');
  const face = mix(paper, wash, mix('#000000', photo, paper));
  for (const ink of ['text-primary', 'text-secondary', 'text-link', 'text-muted']) check(color(ink), face, 4.5, ink);
});

test('role and Settings feedback keeps semantic ink across pending and inherited states', () => {
  const tint = fraction(light, /\.rac-state-badge, \.channel-roles-badge\.badge-admin \{([^}]+)/);
  for (const [selector, ink] of [['.rac-state-held', 'success'], ['.rac-state-added', 'text-link'],
    ['.rac-state-edited', 'warning'], ['.rac-state-removed', 'danger'], ['.channel-roles-badge.badge-admin', 'danger']]) {
    hasLightStyle(selector, 'color: var(--' + ink + ')');
    check(color(ink), mix(color(ink), tint, color('bg-card')), 4.5, selector);
  }
  for (const [state, ink] of [['error', 'danger'], ['success', 'success']]) {
    hasLightStyle('.settings-hint.' + state, 'color: var(--' + ink + ')');
    pair(ink, 'hb-settings-page', 4.5);
  }
  for (const selector of ['.rac-role-card.rac-card-removed', '.rac-inherited-section .rac-role-card',
    '.rac-card-level', '.rac-card-locked', '.role-sidebar-level', '.role-sidebar-section-label']) {
    hasLightStyle(selector, 'opacity: 1');
  }
  for (const selector of ['.rac-user-item.active', '.rac-channel-item.active', '.channel-roles-member.selected',
    '.channel-roles-role-item.active']) hasLightStyle(selector, 'background: var(--bg-active)');
  hasLightStyle('.rac-role-card.rac-card-dirty', 'border-color: var(--warning)');
  hasLightStyle('.channel-roles-badge[style]', '-webkit-text-fill-color: var(--danger)');
  hasLightStyle('.channel-roles-badge .badge-scope', 'color: var(--text-muted)');
  check(color('danger'), mix('#e74c3c', .2, color('bg-card')), 4.5, 'self-admin badge on the dialog');
  pair('text-muted', 'bg-hover', 4.5);
});

test('the profile card and admin editor keep hidden badges and role names legible', () => {
  const selector = '.profile-popup :is(.profile-popup-role-hidden, .profile-badge.is-hidden';
  hasLightStyle(selector, 'opacity: 1');
  hasLightStyle(selector, 'dashed var(--text-muted)');
  hasLightStyle('.badge-admin-row.is-off > :is(.badge-icon, .badge-admin-text)', 'opacity: 1');
  hasLightStyle('.badge-admin-row.is-off', 'border-style: dashed');
  hasLightStyle('.role-style-preview-name', '-webkit-text-fill-color: color-mix');
  hasLightStyle('.role-style-preview-name', 'background-blend-mode: multiply');
  const lightestName = mix('#ffffff', parseFloat(color('hb-name-weight')) / 100, color('text-primary'));
  check(lightestName, color('bg-tertiary'), 4.5, 'hidden role and role preview');
  const initials = read('public/js/modules/app-utilities.js').match(/_getUserColor\(username\)\s*\{[^}]*?const colors = \[([^\]]+)\]/)[1];
  const alpha = Number(darkPalette['--hb-on-media-fill'].match(/, ([.\d]+)\)$/)[1]);
  hasLightStyle('.rac-user-avatar:not(img)', 'linear-gradient(var(--hb-on-media-fill)');
  hasLightStyle('span.channel-roles-member-avatar', '-webkit-text-fill-color: var(--text-primary)');
  for (const tint of initials.match(/#[\da-f]{6}/gi)) {
    check(color('text-primary'), mix('#ffffff', alpha, tint), 4.5, 'role assignment avatar ' + tint);
  }
});

test('call controls retain readable ink on paper, glass and the fullscreen stage', () => {
  const layout = require('../plugins/HabitatLayout.plugin.js').CSS;
  hasLightStyle('[data-haven-region="message-area"] > [data-habitat-call-stage]:is(:fullscreen, :-webkit-full-screen)',
    'background: var(--hb-stage-surface)');
  hasLightStyle(':is(:fullscreen, :-webkit-full-screen) #voice-users > .surface-state', 'color: var(--text-muted)');
  assert.match(layout, /\.webcam-tile, \.screen-share-tile\) \{[^{}]*background: var\(--hb-media-surface\)/);
  assert.match(layout, /\[data-habitat-tools\] > button\.muted \{[^{}]*color: var\(--danger\)/);
  assert.match(base, /\.channel-voice-user \.cvu-deafen \{\s*order: 2;[^}]*color: var\(--text-muted\);/);
  for (const surface of ['bg-secondary', 'bg-hover', 'hb-rail', 'hb-rail-hover']) pair('danger', surface, 3);
  pair('danger-text', 'danger', 4.5);

  hasLightStyle('.stream-audio-controls', '--danger: var(--hb-video-danger)');
  for (const selector of ['.stream-audio-controls .stream-vol-slider', '.fullscreen-stream-cell-volume']) {
    hasLightStyle(selector, '--accent: var(--hb-on-media)');
    hasLightStyle(selector, '--track-bg: var(--hb-video-track)');
  }
  hasLightStyle('.fullscreen-stream-cell-volume', 'background: var(--hb-media-plate)');
  hasLightStyle('.stream-audio-controls .stream-vol-pct', 'color: var(--hb-on-media)');
  hasLightStyle('[data-habitat-on-camera] .voice-stream-badge.watching', 'background: var(--hb-media-plate)');
  hasLightStyle('[data-habitat-on-camera] .voice-stream-badge.watching', 'color: var(--hb-on-media)');
  hasLightStyle('.voice-status-icon:is(.is-muted, .is-deafened)::after', 'background: var(--hb-video-danger)');
  for (const control of ['[data-habitat-stage-controls] > button', '.stream-mute-btn', '.stream-close-btn',
    '.fullscreen-call-control', '[data-habitat-enlarge]', '.fullscreen-stream-cell-focus']) {
    hasLightStyle(control, 'outline-color: var(--hb-on-media) !important');
    hasLightStyle(control, 'outline-offset: -');
  }
  hasLightStyle('[data-habitat-enlarge]', 'border: .125rem solid var(--hb-media-surface)');
  const glass = darkPalette['--hb-media-plate'].match(/rgba\((\d+), (\d+), (\d+), ([.\d]+)\)/).slice(1).map(Number);
  for (const frame of ['#000000', '#ffffff']) {
    const plate = mix(glass.slice(0, 3), glass[3], frame);
    check(color('hb-video-track'), plate, 3, 'track on video');
    check('#ffffff', color('hb-video-track'), 3, 'thumb on track');
    check('#ffffff', plate, 4.5, 'volume percentage');
    check(color('hb-video-danger'), mix('#ffffff', .15, plate), 3, 'muted audio on hovered glass');
  }
});

test('the speaking ring clears 3:1 on default, coloured and photo tiles', () => {
  const faces = [...base.matchAll(/--hb-face-bg: (#[\da-f]+);/g)].map(match => match[1]);
  assert.ok(faces.length > 0);
  const tint = fraction(base, /\.voice-user-item:not\(\[data-habitat-on-camera\]\) \{([^}]+)/);
  for (const palette of palettes) {
    const ring = palette['--hb-ring-speaking'].match(/^inset 0 0 0 \.125rem var\((--[\w-]+)\)/);
    assert.ok(ring);
    const ink = palette[ring[1]];
    const backdrop = palette['--bg-secondary'];
    check(ink, backdrop, 3, 'photo tile');
    for (const face of [palette['--accent'], ...faces]) {
      check(ink, mix(face, tint, backdrop), 3, 'tile with face ' + face);
    }
  }
  assert.match(color('hb-ring-speaking'), /, inset 0 0 0 \.1875rem var\(--bg-primary\)$/);
  pair('success', 'bg-primary', 3);
});

test('both voice room locations keep a green connected speaker and readable occupancy and audio marks', () => {
  assert.match(light, /#channel-list \.channel-item\[data-habitat-room-row\]\[data-voice-connected\] > \.channel-hash \{ color: var\(--success\)/);
  assert.match(base, /\.channel-item\[data-habitat-room-row\] \[data-habitat-limit\] \{[^}]*background: var\(--bg-tertiary\); color: var\(--text-muted\)/);
  assert.match(base, /\.channel-voice-user \.cvu-deafen \{\s*order: 2;[^}]*color: var\(--text-muted\);/);
  assert.match(read('plugins/HabitatLayout.plugin.js'), /\[data-habitat-tools\] > button\.muted \{[^}]*color: var\(--danger\)/);
  assert.match(light, /\[data-habitat-menu="account"\] > :is\(#voice-mute-btn, #voice-deafen-btn\)\.muted:not\(:hover, :focus-visible\) \{ color: var\(--danger\)/);
  assert.match(light, /#channel-list \.ch-disabled-badge::after \{ background: var\(--danger\)/);
  const opacity = Number(read('public/css/style-sidebar.css').match(/\.ch-disabled-badge \{[^}]*opacity: ([.\d]+)/)[1]);
  pair('text-muted', 'bg-tertiary', 4.5);
  for (const surface of ['bg-secondary', 'bg-hover', 'bg-active']) {
    pair('success', surface, 3);
    pair('danger', surface, 3);
    check(mix(color('danger'), opacity, color(surface)), color(surface), 3, 'disabled feature slash on ' + surface);
  }
  pair('danger', 'hb-rail', 3);
  pair('danger', 'bg-card', 4.5);
});

test('muted DMs, untagged conversations, hidden channels and pop-out times keep full ink', () => {
  assert.match(light, /#dm-list \.dm-item\[data-muted\] > \.channel-name \{ color: inherit; opacity: 1;/);
  assert.match(light, /#channel-list \.hidden-channels-bar, #dm-list \.dm-category-header \{ opacity: 1 !important;/);
  assert.match(light, /\.dm-pip-messages \.message-time \{ opacity: 1;/);
  for (const surface of ['bg-secondary', 'bg-hover', 'bg-active']) pair('text-muted', surface, 4.5);
  const tint = Number(light.match(/\.dm-pip-banner \{ opacity: ([.\d]+)/)[1]);
  check(color('text-muted'), mix('#000000', tint, color('bg-primary')), 4.5, 'time on a black DM banner');
});

test('pale role dots have a visible edge and drawer close buttons keep their hover step', () => {
  assert.match(light, /\[data-haven-region="member-list"\] \.user-role-dot \{ border-color: var\(--text-muted\)/);
  assert.match(light, /\.mobile-panel-close \{ background: var\(--bg-tertiary\)/);
  assert.match(light, /\.mobile-panel-close:hover \{ background: var\(--bg-hover\)/);
  for (const surface of ['bg-secondary', 'bg-hover']) pair('text-muted', surface, 3);
  for (const surface of ['bg-tertiary', 'bg-hover']) pair('text-primary', surface, 3);
});

test('thread mentions and the low-disk notice use warning ink on an opaque warning fill', () => {
  assert.match(light, /\.header-actions-box > #thread-mentions-pill, \.disk-low-banner \{\s*background: var\(--warning\); color: var\(--warning-text\);[^}]*opacity: 1;/);
  assert.match(light, /\.disk-low-dot \{ background: currentColor;/);
  pair('warning-text', 'warning', 4.5);
  const tint = fraction(light, /\.header-actions-box > #thread-mentions-pill:hover \{([^}]+)/);
  check(color('warning-text'), mix(color('warning'), tint, color('text-primary')), 4.5, 'thread count on hover');
});

test('banner glass keeps its title, controls and focus visible over bright artwork', () => {
  assert.match(light, /\.main\.banner-mode-shaded > \.channel-header \{ background-color: var\(--hb-scrim\) !important;/);
  assert.match(light, /\.main\.banner-mode-minimal > \.channel-header > :is\(\.channel-info, \.voice-controls, \.header-actions-box, \.mobile-menu-btn\) \{\s*background-color: var\(--hb-media-plate\)/);
  assert.match(light, /\.channel-info \{\s*--text-secondary: var\(--hb-on-media\)/);
  assert.match(light, /:is\(\.channel-info, \.channel-topic-bar,[^}]*--bg-active: var\(--hb-media-plate-hover\)/);
  assert.match(light, /\.channel-info #dm-private-tag \{ --accent: var\(--hb-on-media\)/);
  assert.match(light, /\.voice-controls > \[data-habitat-call-view\] \{ color: var\(--hb-on-media\)/);
  assert.match(light, /\.voice-controls > \[data-habitat-call-view\]\[aria-pressed="true"\] \{ background: var\(--accent\)/);
  assert.match(light, /\.channel-info \.channel-topic-toggle \{ opacity: 1;/);
  assert.match(light, /\[data-habitat-channel-tools\] > summary:focus-visible\) \{\s*outline-color: var\(--hb-on-media\) !important; outline-offset: -\.125rem !important;/);
  for (const token of ['--hb-scrim', '--hb-media-plate', '--hb-media-plate-hover']) {
    const [r, g, b, alpha] = darkPalette[token].match(/^rgba\((\d+), (\d+), (\d+), ([.\d]+)\)$/).slice(1).map(Number);
    check('#ffffff', mix([r, g, b], alpha, '#ffffff'), 4.5, token + ' over white');
  }
  check('#ffffff', color('accent'), 3, 'pressed stage shortcut');
});

test('relocated topic and paper header popovers leave photographic header treatments behind', () => {
  assert.match(light, /\[data-habitat-channel-menu\] > #channel-topic-bar \{\s*background: transparent !important; color: var\(--text-secondary\); text-shadow: none;/);
  assert.match(light, /:is\(\[data-habitat-channel-menu\], \[data-habitat-header-search\], \.e2e-dropdown\) \{\s*text-shadow: none;/);
  pair('text-secondary', 'bg-card', 4.5);
});

test('the fully transparent banner outlines only its exposed controls and lettering', () => {
  const rule = light.match(/\.main\.banner-mode-transparent \.channel-header :is\(([^}]+)\) \{([^}]+)\}/);
  assert.ok(rule);
  for (const element of ['.channel-info', '.mobile-menu-btn', '[data-habitat-reading-tools] > button', '[data-habitat-channel-tools] > summary']) {
    assert.ok(rule[1].includes(element));
  }
  assert.equal((rule[2].match(/drop-shadow\([^()]*var\(--bg-primary\)\)/g) || []).length, 4);
  assert.doesNotMatch(rule[2], /background/);
  for (const ink of ['text-primary', 'text-secondary', 'text-muted']) pair(ink, 'bg-primary', 4.5);
});

test('rail pills use solid primary ink and unread counts keep white digits on red', () => {
  const pill = base.match(/\.server-icon:where\(\.home, \.remote, \[data-habitat-inbox\]\)::before \{([^}]+)\}/)[1];
  assert.match(pill, /background: var\(--text-primary\)/);
  assert.doesNotMatch(pill, /border:/);
  for (const palette of palettes) {
    check(palette['--text-primary'], palette['--hb-rail'], 3, 'rail pill');
    check(palette['--hb-badge-ink'], palette['--hb-badge'], 4.5, 'count digits');
    check(palette['--hb-badge'], palette['--hb-rail'], 3, 'rail count');
  }
  const counts = base.match(/([^{}]+)\{\s*background: var\(--hb-badge\);/)[1];
  for (const target of ['.dm-unread-count', '.mentions-btn-count', '[data-habitat-count]:not(:empty)',
    '.dm-item > .channel-badge', '.channel-badge[data-mentions]']) assert.ok(counts.includes(target));
});

test('paper help and resting channel labels gain a third tier, and field edges clear both surfaces', () => {
  hasLightStyle('#channel-list .channel-item:not(:hover, .active)', '--text-muted: var(--hb-muted-on-paper)');
  hasLightStyle('.settings-desc, .call-preview-loopback-hint', 'color: var(--hb-muted-on-paper)');
  for (const surface of ['bg-primary', 'bg-secondary', 'hb-settings-page']) {
    pair('hb-muted-on-paper', surface, 4.5);
    assert.ok(contrast(color('text-secondary'), color(surface)) > contrast(color('hb-muted-on-paper'), color(surface)));
  }
  assert.match(base, /textarea, select, #search-container\):not\(:where\(\.has-profile-theme \*\)\) \{\s*--border: var\(--hb-control-edge\);\s*--border-light: var\(--hb-control-edge\);/);
  for (const palette of palettes) {
    for (const surface of ['bg-input', 'bg-card', 'bg-primary']) {
      check(palette['--hb-control-edge'], palette['--' + surface], 3, 'field boundary on ' + surface);
    }
  }
});

test('native rail action marks follow the selected menu row ink', () => {
  assert.match(light, /\[data-habitat-menu="rail"\] > \.server-icon:is\(:hover, :focus-visible\) > \.server-icon-text \{ color: inherit;/);
  assert.match(base, /background: var\(--hb-menu-fill\); color: var\(--hb-on-media\)/);
  assert.equal(color('hb-menu-fill'), 'var(--accent)');
  check('#ffffff', color('accent'), 3, 'rail action on jade');
});

test('mentions, reactions, hover, selection and search hits keep their contrast after mixing', () => {
  const primary = color('bg-primary');
  const accent = color('accent');
  const chip = base.match(/\[data-haven-page="app"\] \.mention\s*\{([^}]+)/)[1];
  const tint = fraction(chip, /(background: [^;]+)/);
  const ink = fraction(chip, /(color: [^;]+)/);
  for (const signal of [accent, color('warning')]) {
    check(mix(signal, ink, color('text-primary')), mix(signal, tint, primary), 4.5, 'mention');
  }
  const mentionRule = '#messages > :is(.message, .message-compact)[data-mentions-me]:where(:not(.msg-selected, .highlight-flash, .editing[data-mentions-me="body"]))';
  assert.ok(base.includes(mentionRule) && light.includes(mentionRule));
  const band = light.split(mentionRule)[1].split('}')[0];
  assert.match(band, /background-image: linear-gradient\(var\(--warning\) 0 0\)/);
  const normalWash = Number(band.match(/var\(--hb-mention-gold\) var\(--hb-mention-wash, (\d+)%\)/)[1]) / 100;
  const hoverWash = Number(light.match(/#messages > \[data-mentions-me\]:hover \{ --hb-mention-wash: (\d+)%/)[1]) / 100;
  assert.ok(hoverWash > normalWash);
  for (const wash of [normalWash, hoverWash]) {
    const surface = mix(color('hb-mention-gold'), wash, primary);
    assert.ok(surface[0] >= surface[1] && surface[1] - surface[2] > 15, 'warm yellow mention wash');
    check(color('text-muted'), surface, 4.5, 'time on mentioned row');
    check(color('warning'), surface, 3, 'edge on mentioned row');
  }
  const spineAlpha = Number(base.match(/\.reply-banner::before \{[^}]*opacity: ([.\d]+)/)[1]);
  check(mix(color('text-muted'), spineAlpha, primary), primary, 3, 'reply spine');
  const own = fraction(base, /\.reaction-badge\.own\s*\{([^}]+)/);
  check(color('accent-hover'), mix(accent, own, primary), 4.5, 'own reaction count');
  pair('text-secondary', 'bg-secondary', 4.5);
  const hover = fraction(base, /\.message-row:hover, #messages > \.message-compact:hover\s*\{([^}]+)/);
  check(color('text-muted'), mix(color('bg-hover'), hover, primary), 4.5, 'hover time');
  const selection = fraction(base, /::selection\s*\{([^}]+)/);
  for (const bg of surfaces.slice(0, 4)) check(color('text-primary'), mix(accent, selection, color(bg)), 4.5, 'selection on ' + bg);
  assert.match(base, /#channel-list \.channel-voice-user\.talking\s*\{[^}]*background: transparent/);
  assert.match(base, /\.channel-voice-user\.talking \[data-habitat-face\]::before \{\s*box-shadow: 0 0 0 \.125rem var\(--success\)/);
  pair('led-on', 'bg-secondary', 3);
  const [r, g, b, alpha] = color('accent-glow').match(/^rgba\((\d+), (\d+), (\d+), ([.\d]+)\)$/).slice(1).map(Number);
  for (const bg of ['bg-primary', 'bg-secondary']) {
    check(color('accent-hover'), mix([r, g, b], alpha, color(bg)), 4.5, 'search hit on ' + bg);
  }
});

test('the actual focus outline and a worst-case black banner remain visible', () => {
  const ink = base.match(/html\[data-haven-theme-api="1"\] :focus-visible,[^{]*\{\s*outline: [^;]* solid var\(--([\w-]+)\) !important/)[1];
  for (const bg of surfaces) pair(ink, bg, 3);
  const alpha = Number(light.match(/> \.server-banner-img[^{}]*\{\s*opacity: ([.\d]+)/)[1]);
  const banner = mix([0, 0, 0], alpha, color('bg-primary'));
  for (const fg of ['text-muted', 'text-primary', 'text-secondary', 'text-link']) check(color(fg), banner, 4.5, fg + ' over banner');
});

test('official role badges share the readable solid and gradient inks and a spoiler hides both', () => {
  assert.match(light, /\.msg-highlight-badge\) \{\s*-webkit-text-fill-color: color-mix\(/);
  assert.match(light, /\.msg-highlight-badge\) > \.role-gradient \{[^}]*background-blend-mode: multiply/);
  assert.match(light, /\n\.spoiler:not\(\.revealed\) \.mention-role \{ visibility: hidden; \}/);
  check(mix('#ffffff', parseFloat(color('hb-name-weight')) / 100, color('text-primary')), color('bg-primary'), 4.5, 'white official role');
});

test('preview and attachment labels work in threads and floating DMs as well as the main feed', () => {
  assert.match(light, /\n\.link-preview \.lp-site \{ color: var\(--text-muted\)/);
  assert.match(light, /\n\.lp-size-menu \{ background: var\(--hb-popover-surface\); border-color: var\(--hb-popover-edge\); box-shadow: var\(--hb-elev-popover\)/);
  assert.match(read('public/css/style-presence-connections.css'), /\.file-download-link\.risky-file \.file-name \{[^}]*color: var\(--error,/);
  assert.equal(color('error'), 'var(--danger)');
  assert.match(light, /\n\.file-download-arrow \{ opacity: 1/);
  for (const bg of ['bg-secondary', 'bg-tertiary']) {
    pair('text-muted', bg, 4.5);
    pair('danger', bg, 4.5);
    pair('text-link', bg, 3);
  }
  const controls = read('public/css/style-media-controls.css');
  const selectedWash = fraction(controls, /\.lp-size-menu button\[aria-checked="true"\] \{([^}]+)/);
  check(color('accent'), mix(color('accent'), selectedWash, color('bg-card')), 4.5, 'selected size');
});

test('timestamps and secondary-feed reactions use the paper, hover and selected colours', () => {
  assert.match(light, /\n\.chat-timestamp \{ background: var\(--bg-tertiary\)/);
  assert.match(light, /\n\.reaction-badge:hover \{ background: var\(--bg-hover\)/);
  assert.match(light, /\n\.reaction-badge\.own \{ background: color-mix\(in srgb, var\(--accent\) \d+%, var\(--bg-primary\)\); color: var\(--accent-hover\)/);
  const tint = fraction(light, /\.reaction-badge\.own \{([^}]+)/);
  check(color('accent-hover'), mix(color('accent'), tint, color('bg-primary')), 4.5, 'my reaction');
});

test('menu state badges, submenu arrows and picker categories stay legible on their row fills', () => {
  assert.match(light, /\.cfn-badge\.cfn-on \{ color: var\(--success\); background: color-mix\(in srgb, var\(--success\) \d+%, var\(--bg-card\)\)/);
  const badgeWash = fraction(light, /\.cfn-badge\.cfn-on \{([^}]+)/);
  check(color('success'), mix(color('success'), badgeWash, color('bg-card')), 4.5, 'enabled channel function');
  assert.match(light, /\[data-haven-page\] :is\(\.user-ctx-arrow, \.cfn-arrow\) \{ color: inherit; opacity: 1/);
  assert.match(light, /\[data-haven-page\] :is\(\.emoji-tab, \.emoji-section-tab, \.sticker-pack-btn, \.reaction-gear-btn\) \{ opacity: 1/);
  assert.match(light, /\.mention-item:is\(:hover, \.active\) \.mention-item-handle \{ opacity: 1/);
  assert.match(light, /\.slash-item:is\(:hover, \.active\) :is\(\.slash-args, \.slash-desc\) \{ color: var\(--accent-text\)/);
  pair('accent-text', 'accent', 4.5);
  pair('text-secondary', 'bg-card', 4.5);
  pair('text-secondary', 'bg-tertiary', 4.5);
  pair('text-muted', 'bg-card', 3);
  pair('accent-text', 'accent', 3);
});

test('inline author ink preserves hue and contrast for all twelve palette colours and white roles', () => {
  const names = read('public/js/modules/app-utilities.js').match(/_getUserColor\(username\)\s*\{[^}]*?const colors = \[([^\]]+)\]/)[1]
    .match(/#[\da-f]{6}/gi);
  assert.equal(names.length, 12);
  assert.match(light, /-webkit-text-fill-color: color-mix\(in srgb, currentColor var\(--hb-name-weight\), var\(--text-primary\)\)/);
  assert.match(light, /background-color: color-mix\(in srgb, var\(--bg-primary\) var\(--hb-name-weight\), var\(--text-primary\)\);\s*background-blend-mode: multiply/);
  const weight = parseFloat(color('hb-name-weight')) / 100;
  for (const input of [...names, '#ffffff']) {
    const ink = mix(input, weight, color('text-primary'));
    for (const bg of surfaces.slice(0, 7)) check(ink, color(bg), 4.5, input + ' on ' + bg);
  }
});

test('hover and badge fills work independently of :has support', () => {
  const rules = [...stripCommentsAndImport(light).matchAll(/([^{}]+)\{([^{}]*)\}/g)];
  const hover = rules.find(([_, selectors]) => selectors.includes('.donor-chip') && selectors.includes('.user-role-badge'));
  assert.doesNotMatch(hover[1], /:has\(/);
  assert.match(hover[2], /background: var\(--bg-hover\)/);
  const permission = rules.find(([_, selectors]) => selectors.trim() === '.rac-perm-item:not(.checked, :has(:checked), .disabled):hover');
  assert.match(permission[2], /background: var\(--bg-hover\)/);
});

test('a destructive menu row takes white letters on its danger fill', () => {
  // Grafit lifts the resting danger ink to two ids through #status-picker; the fill rule needs the same weight.
  assert.match(base, /#status-picker\)\s*:is\(\.danger, \.user-ctx-danger, #logout-btn, \[data-action="delete"\]\) \{ color: var\(--danger\); \}/);
  const rule = [...stripCommentsAndImport(light).matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .find(([, selectors]) => selectors.includes('#logout-btn') && selectors.includes(':is(:hover, :focus-visible)'));
  assert.ok(rule, 'Light needs a danger hover rule');
  assert.match(rule[1], /\.thread-msg-overflow, #status-picker\)\s*:is\(\.danger/);
  assert.match(rule[2], /background: var\(--hb-menu-danger\); color: var\(--danger-text\)/);
  assert.equal(color('hb-menu-danger'), 'var(--danger)');
  pair('danger-text', 'danger', 4.5);
  const darkFill = darkPalette['--hb-menu-danger'].match(/^color-mix\(in srgb, var\(--danger\) (\d+)%, var\(--hb-media-surface\)\)$/);
  assert.ok(darkFill);
  assert.match(base, /background: var\(--hb-menu-danger\); color: var\(--hb-on-media\)/);
  assert.equal(darkPalette['--hb-on-media'], '#fff');
  check('#ffffff', mix(darkPalette['--danger'], Number(darkFill[1]) / 100, darkPalette['--hb-media-surface']), 4.5, 'dark destructive action');
});

function lin(c) { c /= 255; return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; }
function enc(c) { c = Math.min(1, Math.max(0, c)); return Math.round(255 * (c <= .0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - .055)); }
function toOklab(hex) {
  const [r, g, b] = rgb(hex).map(lin);
  const l = Math.cbrt(.4122214708 * r + .5363325363 * g + .0514459929 * b);
  const m = Math.cbrt(.2119034982 * r + .6806995451 * g + .1073969566 * b);
  const s = Math.cbrt(.0883024619 * r + .2817188376 * g + .6299787005 * b);
  return [.2104542553 * l + .793617785 * m - .0040720468 * s, 1.9779984951 * l - 2.428592205 * m + .4505937099 * s,
    .0259040371 * l + .7827717662 * m - .808675766 * s];
}
function fromOklab([L, a, b]) {
  const l = (L + .3963377774 * a + .2158037573 * b) ** 3, m = (L - .1055613458 * a - .0638541728 * b) ** 3,
    s = (L - .0894841775 * a - 1.291485548 * b) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + .2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - .3413193965 * s,
    -.0041960863 * l - .7034186147 * m + 1.707614701 * s].map(enc);
}

test('role names keep their hue in Light: only light roles are darkened, by OKLCH lightness', () => {
  const declaration = light.match(/-webkit-text-fill-color: oklch\(from currentColor min\(l, ([\d.]+)\) c h\);/);
  assert.ok(declaration, 'the relative-colour role ink');
  // It must follow the color-mix fallback and must not use var(), which would void that fallback.
  assert.match(light, /currentColor var\(--hb-name-weight\), var\(--text-primary\)\);\n(?:\s*\/\*[\s\S]*?\*\/\n)?\s*-webkit-text-fill-color: oklch/);
  const ceiling = Number(declaration[1]);
  const roles = read('public/js/modules/app-utilities.js').match(/_getUserColor\(username\)\s*\{[^}]*?const colors = \[([^\]]+)\]/)[1]
    .match(/#[\da-f]{6}/gi);
  for (const input of [...roles, '#e74c3c', '#3498db', '#2ecc71', '#f1c40f', '#ffffff', '#00ff00', '#ffff00', '#00ffff']) {
    const [L, a, b] = toOklab(input);
    const ink = fromOklab([Math.min(L, ceiling), a, b]);
    for (const bg of surfaces.slice(0, 7)) check(ink, color(bg), 4.5, input + ' on ' + bg);
  }
  // Admin red stays plainly red instead of the near-black rgb(81, 45, 40) of the fixed mix.
  const [r, g, b] = fromOklab([Math.min(toOklab('#e74c3c')[0], ceiling), ...toOklab('#e74c3c').slice(1)]);
  assert.ok(r >= 140 && r > 4 * Math.max(g, b, 1), `admin red became rgb(${r}, ${g}, ${b})`);
});

test('link embeds sit on the grey secondary surface with only their left bar', () => {
  const selector = ':is(#messages, #thread-messages, .dm-pip-messages, .search-result-content) .link-preview:is(.link-preview--rich, .link-preview--yt)';
  hasLightStyle(selector, 'background: var(--bg-secondary); border: 0; border-inline-start: .25rem solid var(--lp-accent, var(--border-light))');
  hasLightStyle(selector + ':hover', 'background: var(--bg-tertiary)');
  assert.notEqual(color('bg-secondary'), color('bg-primary'));
});

test('the stage dock More button keeps the dark round surface of its siblings', () => {
  // Grafit's .voice-panel-btn fill has three attribute and class weights; the dock rule has one.
  assert.match(base, /\[data-haven-page="app"\] \.voice-panel-btn:not\(\.active, \.muted, \.sharing, \.voice-panel-leave\) \{\s*background-color: var\(--bg-active\)/);
  const selector = '[data-haven-page="app"] [data-habitat-stage-controls] > .voice-panel-btn[data-habitat-call-more]';
  hasLightStyle(selector, 'border-radius: 50%; color: var(--hb-on-media); background-color: var(--hb-media-plate)');
  hasLightStyle(selector + ':enabled:hover', 'color: var(--hb-on-media); background-color: var(--hb-media-plate-hover)');
});

test('paper fields and selected controls retain distinct edges while focus moves', () => {
  for (const selector of ['.habitat-status-field:not(:focus-within)', '.pinned-item-actions > button', '#search-panel-list .search-result-jump']) {
    hasLightStyle(selector, 'border-color: var(--hb-control-edge)');
  }
  for (const selector of ['#quick-switcher-input', '.library-field input::file-selector-button']) {
    hasLightStyle(selector, 'outline: .0625rem solid var(--hb-control-edge)');
  }
  hasLightStyle('#jump-to-bottom[data-habitat-present]', 'border-block-start: .0625rem solid var(--hb-control-edge)');
  for (const selector of ['.auth-tabs .auth-tab.active', '.gif-tab).active', '.sfp-sort-btn[aria-pressed="true"]',
    '[data-habitat-thread-order] input:checked + span', '.quick-switcher-item.selected']) {
    hasLightStyle(selector, 'background-image: linear-gradient(var(--accent) 0 0)');
  }
  const switchFocus = ':is(#settings-modal, #role-modal, #perm-matrix-overlay) input[type="checkbox"]:checked:focus-visible';
  hasLightStyle(switchFocus, 'outline-color: var(--accent) !important');
  hasLightStyle(switchFocus, 'outline-offset: .125rem !important');
  for (const face of ['bg-card', 'bg-input', 'bg-active', 'bg-hover']) {
    pair('hb-control-edge', face, 3);
    pair('accent', face, 3);
  }
});

test('secondary text and reorderable items keep their ink in Light', () => {
  for (const selector of ['.auth-version', '.thread-preview-empty', '.perm-user-badge', '.aml-member-channels',
    '.soundboard-btn.hidden-sound', ':is(.sb-hotkey-set, .sb-hide-btn)', '.soundboard-btn.sb-dragging', '.manage-server-drag-handle',
    '.manage-server-row.dragging', '.music-queue-row.dragging', '.forum-topic-closed']) {
    hasLightStyle(selector, 'opacity: 1');
  }
  hasLightStyle('.soundboard-btn.hidden-sound', 'border-style: dashed');
  for (const face of ['bg-card', 'bg-tertiary', 'bg-active']) {
    for (const ink of ['text-secondary', 'text-muted', 'accent']) pair(ink, face, 4.5);
  }
});

test('gallery metadata, thread attachment actions and toast focus use ink for their backing', () => {
  const white = color('accent-text');
  const plate = darkPalette['--hb-media-plate'].match(/[\d.]+/g).map(Number);
  const brightest = mix(plate.slice(0, 3), plate[3], '#ffffff');
  hasLightStyle('#messages.forum-gallery .forum-topic-body', 'background: var(--hb-media-plate)');
  for (const selector of ['#messages.forum-gallery :is(.forum-topic-title', '.forum-topic-meta, .forum-topic-author, .forum-topic-replies', '.forum-topic-edit, .forum-close-btn)']) {
    hasLightStyle(selector, 'color: var(--hb-on-media)');
  }
  hasLightStyle('#messages.forum-gallery .forum-topic-author', '-webkit-text-fill-color: currentColor');
  hasLightStyle('#messages.forum-gallery .forum-unread-dot', 'background: var(--hb-on-media)');
  hasLightStyle('#messages.forum-gallery .forum-topic-body :focus-visible', 'outline-color: var(--hb-on-media)');
  hasLightStyle('.image-queue-remove:is(:hover, :focus-visible)', 'opacity: 1');
  hasLightStyle('#thread-image-queue-bar .image-queue-remove:focus-visible', 'outline-color: var(--hb-on-media)');
  assert.match(light, /@media \(hover: none\)\s*\{\s*#thread-image-queue-bar \.image-queue-remove \{ opacity: 1;/);
  hasLightStyle('#toast-container button:focus-visible', 'outline-color: var(--hb-on-media)');
  hasLightStyle('#toast-container .toast', 'background: var(--hb-toast-surface)');
  // The dark rail is a token that names the shared dark rail colour.
  const darkRail = darkPalette['--hb-rail'].replace(/^var\((--[\w-]+)\)$/, (_, name) => darkPalette[name]);
  assert.equal(color('hb-toast-surface'), darkRail);
  check(white, brightest, 4.5, 'gallery caption on a white frame');
  check(white, color('danger'), 4.5, 'focused remove action');
  check(white, color('hb-toast-surface'), 4.5, 'graphite toast');
  const tint = fraction(base, /#toast-container \.toast::before \{([^}]+)/);
  for (const ink of ['accent', 'success', 'warning', 'danger']) {
    check(mix(color(ink), tint, white), color('hb-toast-surface'), 3, ink + ' toast icon');
  }
});

test('thread and forum initials remain legible on every username swatch', () => {
  const swatches = read('public/js/modules/app-utilities.js').match(/_getUserColor\(username\)\s*\{[^}]*?const colors = \[([^\]]+)\]/)[1]
    .match(/#[\da-f]{6}/gi);
  for (const selector of ['.thread-participant-initial', '.thread-msg-avatar-initial', '#messages.forum-feed .forum-topic-avatar[style]']) {
    hasLightStyle(selector, 'color: var(--hb-initial-ink)');
  }
  for (const swatch of swatches) check(color('hb-initial-ink'), swatch, 4.5, 'initial on ' + swatch);
  const spoiler = '--hb-spoiler-fill: color-mix(in srgb, var(--text-muted) 70%, var(--bg-primary))';
  hasLightStyle('#thread-messages .spoiler', spoiler);
  check(mix(color('text-muted'), .7, color('bg-primary')), color('bg-secondary'), 3, 'concealed thread spoiler');
});

test('the DM timer and photo controls use ink for their own backing', () => {
  hasLightStyle('.main:is(.banner-mode-shaded, .banner-mode-minimal) .channel-info [data-habitat-dm-call-line]', 'color: var(--hb-on-media)');
  const white = color('accent-text');
  for (const token of ['--hb-scrim', '--hb-media-plate']) {
    const [r, g, b, alpha] = darkPalette[token].match(/[\d.]+/g).map(Number);
    check(white, mix([r, g, b], alpha, white), 4.5, token + ' over the brightest picture');
  }
  const close = '.profile-popup:not(.has-profile-theme) .profile-popup-banner.has-banner-image .profile-popup-close';
  hasLightStyle(close, 'background: var(--hb-media-plate)');
  // A themed cover is the member's colour, so its Close takes the same plate and ring in both palettes.
  const themedClose = '.profile-popup.has-profile-theme .profile-popup-banner .profile-popup-close';
  assert.match(base, new RegExp(themedClose.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ' \\{\\s*background: var\\(--hb-media-plate\\); color: var\\(--hb-on-media\\);'));
  hasLightStyle('.profile-popup:is(.has-profile-theme, :has(> .profile-popup-banner.has-banner-image)) .profile-popup-close:focus-visible',
    'outline-color: var(--hb-on-media) !important');
  hasLightStyle('.profile-popup:is(.has-profile-theme, :has(> .profile-popup-banner.has-banner-image)) .profile-popup-close:focus-visible',
    'outline-offset: -.1875rem !important');
  for (const selector of ['.voice-stream-badge[data-habitat-watch-label]']) {
    hasLightStyle(selector + ':focus-visible', 'outline-color: var(--hb-on-media) !important');
    hasLightStyle(selector + ':focus-visible', 'outline-offset: -.1875rem !important');
  }
  hasLightStyle('#habitat-dm-profile:not(.has-profile-theme) [data-i18n="habitat.fullProfile"]', 'border: .0625rem solid var(--hb-control-edge)');
  pair('hb-control-edge', 'bg-card', 3);
  pair('hb-control-edge', 'bg-tertiary', 3);
});

test('selected reactions and stage controls keep a visible mark on jade', () => {
  hasLightStyle('[data-habitat-quick-emoji][aria-checked="true"]:is(:hover, :focus-visible)', 'border-color: var(--accent-text)');
  const header = '#message-area [data-habitat-call-stage]:not(:fullscreen, :-webkit-full-screen) .voice-panel-header button';
  hasLightStyle(header + ':focus-visible', 'outline-color: var(--accent) !important');
  pair('accent', 'hb-raise', 3);
  hasLightStyle(header + '[data-habitat-stage-spread][aria-pressed="true"]:focus-visible', 'outline-color: var(--accent-text) !important');
  pair('accent-text', 'accent', 3);
});

test('notification focus and unavailable relay help stay legible in their rows', () => {
  hasLightStyle('#habitat-notification-settings input:focus-visible', 'outline-offset: .125rem !important');
  for (const surface of ['bg-primary', 'bg-secondary', 'bg-hover', 'bg-active']) pair('accent', surface, 3);
  hasLightStyle('#settings-modal .large-server-choice-disabled', 'opacity: 1; border-style: dashed');
  pair('text-secondary', 'bg-secondary', 4.5);
});

test('filter focus fits inside the list and autocomplete marks the active row in both directions', () => {
  hasLightStyle('#search-filter-popover :is(.sfp-item, .sfp-chip, .sfp-recent-item):focus-visible', 'outline-offset: -.125rem !important');
  const lists = ':is(#mention-dropdown, #channel-dropdown, #emoji-dropdown, #slash-dropdown)';
  const row = lists + ' :is(.mention-item, .emoji-ac-item, .slash-item).active';
  hasLightStyle(row, 'background-image: linear-gradient(var(--accent) 0 0)');
  hasLightStyle(row, 'background-size: 100% .125rem; background-position: bottom');
  hasLightStyle('#search-filter-popover, #mention-dropdown, #channel-dropdown, #emoji-dropdown, #slash-dropdown', '--hb-elev-popover: 0 .5rem 1.5rem var(--hb-shadow-ink)');
  pair('accent', 'bg-hover', 3);
  pair('text-muted', 'bg-hover', 4.5);
});

test('muted server initials and the bell have a known backing over photos and jade', () => {
  hasLightStyle('.server-icon.server-muted:not(.server-dragging)', 'opacity: 1');
  hasLightStyle('.server-icon.server-muted::after', 'mask: none');
  hasLightStyle('.server-icon.server-muted::after', 'background: var(--bg-card) var(--hb-icon-bell-off-sm)');
  assert.match(base, /--hb-icon-bell-off-sm:[^;\n]*stroke='black'/);
  check('#000000', color('bg-card'), 3, 'bell drawing');
  pair('accent-text', 'accent', 4.5);
});

test('the DM encryption warning and Reset action use the same danger ink on paper and banners', () => {
  hasLightStyle('#e2e-menu-btn:is(.e2e-off, .e2e-changed)', 'background: var(--danger); color: var(--danger-text)');
  hasLightStyle('#e2e-dropdown', 'background: var(--hb-popover-surface)');
  hasLightStyle('#e2e-dropdown .e2e-dropdown-item', 'transition: none');
  hasLightStyle('#e2e-dropdown .e2e-danger:is(:hover, :focus-visible)', 'background: var(--hb-menu-danger); color: var(--danger-text)');
  pair('danger-text', 'danger', 4.5);
});
