'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const HavenGlyphs = require('../plugins/HavenGlyphs.plugin.js');
const { contrast } = require('./fixtures/colorContrast');
const icons = require('../scripts/habitat-icons.js');
const { parseThemeMetadata } = require('../src/themeMetadata');

const ROOT = path.join(__dirname, '..');

function themeSource(file) {
  return fs.readFileSync(path.join(ROOT, 'themes', file), 'utf8');
}

test('every Habitat icon override targets a class Haven Glyphs really draws', () => {
  for (const [glyphClass, name] of Object.entries(icons.GLYPHS)) {
    assert.ok(HavenGlyphs.ICON_CODEPOINTS[glyphClass], `${glyphClass} is not a Haven Glyphs class`);
    assert.ok(icons.ICONS[name], `${glyphClass} points at a missing icon: ${name}`);
  }
});

test('Habitat icons are plain stroke paths that survive a CSS data URI', () => {
  for (const [name, spec] of Object.entries(icons.ICONS)) {
    for (const d of [].concat(spec)) {
      assert.match(d, /^[MmLlHhVvAaCcSsZz0-9 .\-]+$/, `${name} has characters outside path data`);
    }
    const svg = icons.svg(name);
    assert.doesNotMatch(svg, /["#]/, `${name} would break out of the url("...") value`);
    assert.match(svg, /stroke-width='1\.75'/);
    assert.match(svg, /viewBox='0 0 24 24'/);
  }
});

test('the interface icons people see most are drawn by Habitat', () => {
  const expected = {
    'fa-gear': 'gear', 'fa-microphone': 'mic', 'fa-volume-high': 'voice',
    'fa-users': 'members', 'fa-lock': 'lock', 'fa-magnifying-glass': 'search',
    'fa-thumbtack': 'pin', 'fa-bell': 'bell', 'fa-trash-can': 'trash'
  };
  for (const [glyphClass, name] of Object.entries(expected)) {
    assert.equal(icons.GLYPHS[glyphClass], name);
  }
});

test('each Habitat theme carries the current generated icon block', () => {
  for (const file of icons.THEMES) {
    const css = themeSource(file);
    const from = css.indexOf(icons.START);
    const to = css.indexOf(icons.END);
    assert.ok(from !== -1 && to > from, `${file} has no icon markers`);
    assert.equal(
      css.slice(from, to + icons.END.length),
      icons.block(),
      `${file} is stale: run node scripts/habitat-icons.js`
    );
    const tokens = new Set([...css.matchAll(/(--hb-icon-[\w-]+)\s*:/g)].map(match => match[1]));
    for (const [, token] of css.matchAll(/var\((--hb-icon-[\w-]+)\)/g)) {
      assert.ok(tokens.has(token), `${file} uses an undrawn mask ${token}`);
    }
    assert.doesNotMatch(css, /https?:\/\/(?!www\.w3\.org\/2000\/svg)/i, `${file} loads something remote`);
  }
});

test('Habitat Grafit is a compatible palette theme with readable accent ink', () => {
  const css = themeSource('habitat-grafit.theme.css');
  const meta = parseThemeMetadata(css);
  assert.equal(meta.name, 'Habitat Grafit');
  assert.equal(meta.compatible, true);
  assert.equal(meta.palette, true);

  const token = (name) => css.match(new RegExp(`${name}:\\s*(#[0-9a-f]{6})`, 'i'))?.[1];
  const pairs = [
    ['--accent-text', '--accent'], ['--danger-text', '--danger'], ['--warning-text', '--warning'],
    ['--text-primary', '--bg-primary'], ['--text-secondary', '--bg-secondary'],
    ['--text-muted', '--bg-primary'], ['--text-muted', '--bg-secondary'], ['--text-link', '--bg-primary'],
    ['--text-muted', '--bg-card'], ['--text-primary', '--bg-input'], ['--text-muted', '--bg-input']
  ];
  for (const [fg, bg] of pairs) {
    const ratio = contrast(token(fg), token(bg));
    assert.ok(ratio >= 4.5, `${fg} on ${bg} is ${ratio.toFixed(2)}:1, below 4.5:1`);
  }
});

test('Grafit Light imports the artwork and fonts and supplies its own gallery swatch', () => {
  const css = themeSource('habitat-grafit-light.theme.css');
  assert.match(css, /^\s*\/\*\*(?:(?!\*\/)[\s\S])*\*\/\s*@import url\("habitat-grafit\.theme\.css"\);/);
  assert.doesNotMatch(css, /HABITAT-ICONS|@font-face|data:image\//);
  const meta = parseThemeMetadata(css);
  assert.equal(meta.name, 'Habitat Grafit Light');
  assert.equal(meta.compatible, true);
  assert.equal(meta.palette, true);
  assert.deepEqual(meta.swatch, { bg: '#ffffff', panel: '#f4f6f6', accent: '#146a55', text: '#1a2120' });
});

test('Habitat Grafit ships every font it names, with the licenses beside them', () => {
  const css = themeSource('habitat-grafit.theme.css');
  const fontDir = path.join(ROOT, 'themes', 'habitat-fonts');
  const faces = [...css.matchAll(/@font-face\s*\{[^}]*\}/g)].map((hit) => hit[0]);
  assert.equal(faces.length, 4, 'two families, each as latin and latin-ext');
  for (const face of faces) {
    const file = face.match(/src:\s*url\("habitat-fonts\/([\w.-]+\.woff2)"\)\s*format\("woff2"\)/)?.[1];
    assert.ok(file, 'a font face loads a woff2 file from the folder beside the theme');
    assert.ok(fs.statSync(path.join(fontDir, file)).size > 1000, `${file} is missing or empty`);
    assert.match(face, /font-display:\s*swap/);
    assert.match(face, /unicode-range:/);
  }
  // Turkish needs ğ, ş and İ (latin-ext) as well as ı, which sits in the latin file.
  assert.ok(faces.some((face) => /figtree-latin-ext/.test(face) && /U\+0100-02BA/.test(face)));
  assert.ok(faces.some((face) => /figtree-latin\.woff2/.test(face) && /U\+0131/.test(face)));
  for (const family of ['Figtree', 'Bricolage Grotesque']) {
    assert.match(css, new RegExp(`--font-(main|heading):\\s*"?${family}"?,`), `${family} leads a font token`);
    assert.match(fs.readFileSync(path.join(fontDir, 'NOTICE.txt'), 'utf8'), new RegExp(family));
  }
  for (const license of ['OFL-Figtree.txt', 'OFL-BricolageGrotesque.txt']) {
    assert.match(fs.readFileSync(path.join(fontDir, license), 'utf8'), /SIL Open Font License, Version 1\.1/);
  }
});

test('every built-in profile badge has Habitat artwork that stays readable', () => {
  const { BUILTIN_ICONS } = require('../src/badges');
  assert.deepEqual(Object.keys(icons.BADGES).sort(), [...BUILTIN_ICONS].sort(),
    'a built-in badge without Habitat artwork would keep the purple disc beside the new tiles');
  const css = themeSource('habitat-grafit.theme.css');
  const luminance = (hex) => {
    const channel = (i) => {
      const v = parseInt(hex.slice(i, i + 2), 16) / 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
  };
  for (const [name, [tile, ink, glyph]] of Object.entries(icons.BADGES)) {
    assert.match(glyph, /^[MmLlHhVvAaCcSsZz0-9 .\-]+$/, `${name} has characters outside path data`);
    const [hi, lo] = [luminance(tile), luminance(ink)].sort((a, b) => b - a);
    assert.ok((hi + 0.05) / (lo + 0.05) >= 4.5, `${name}: the glyph does not stand out from its tile`);
    assert.doesNotMatch(icons.badgeSvg(name), /"/, `${name} would break out of the url("...") value`);
    assert.ok(css.includes(`img.badge-icon[src$="/img/badges/${name}.svg"] { content: var(--hb-badge-${name}); }`),
      `${name} is not swapped in by the theme`);
  }
  // The tiles all differ, so two badges are never told apart by glyph alone.
  assert.equal(new Set(Object.values(icons.BADGES).map(([tile]) => tile)).size, Object.keys(icons.BADGES).length);
});

test('a member profile theme still paints its own card under Habitat Grafit', () => {
  const css = themeSource('habitat-grafit.theme.css');
  const surface = css.match(/\.profile-popup[^{]*\{[^}]*background:\s*var\(--(?:bg-card|hb-popover-surface)\)[^}]*\}/g) || [];
  assert.ok(surface.length > 0, 'the card gets a solid surface');
  for (const rule of surface) {
    assert.match(rule, /\.profile-popup:not\(\.has-profile-theme\)/, 'the solid surface must stand aside for a profile theme');
  }
  // A themed card without a picture takes the default card's cover height; a picture banner keeps the app's own.
  for (const rule of css.match(/[^{}]*\{[^}]*--profile-banner-height:[^}]*\}/g) || []) {
    assert.match(rule, /:not\(:has\(\.has-banner-image\)\)/, 'the banner height belongs to the app when the banner is a picture');
  }
});

test('the manager titles and tools that Haven Glyphs used to skip are named for it', () => {
  for (const selector of ['#emoji-modal .modal > h3', '#sticker-modal .modal > h3', '#sticker-modal label.btn-sm', '.sound-volume']) {
    assert.ok(HavenGlyphs.ICON_EXPLICIT_SELECTOR.split(',').includes(selector), `${selector} is not an explicit icon host`);
  }
  // The managers as a whole stay excluded, so uploaded emojis are left alone.
  assert.match(HavenGlyphs.ICON_EXCLUSION_SELECTOR, /#emoji-modal, #sticker-modal/);
  assert.deepEqual(HavenGlyphs.ICON_MAP['🔀'], ['fa-shuffle']);
  assert.deepEqual(HavenGlyphs.ICON_MAP['🔉'], ['fa-volume-low']);
  for (const glyphClass of ['fa-shuffle', 'fa-volume-low', 'fa-box']) {
    assert.ok(HavenGlyphs.ICON_CODEPOINTS[glyphClass], `${glyphClass} has no Font Awesome fallback`);
    assert.ok(icons.GLYPHS[glyphClass], `${glyphClass} has no Habitat drawing`);
  }
});

test('the voice bar is drawn with Habitat icons and still says what its button does', () => {
  const css = themeSource('habitat-grafit.theme.css');
  for (const name of icons.EXTRA) {
    assert.ok(icons.ICONS[name], `${name} is listed as an extra icon but not drawn`);
    assert.ok(css.includes(`--hb-icon-${name}: url(`), `${name} has no variable in the theme`);
  }
  assert.match(css, /\.voice-bar-icon\s*\{[^}]*mask: var\(--hb-icon-signal\) center \/ contain no-repeat/);
  const leave = (css.match(/\.voice-bar-leave\s*\{[^}]*\}/g) || []).join('\n');
  assert.match(leave, /font-size:\s*0/, 'the word is visually replaced by the hang-up icon');
  assert.doesNotMatch(leave, /display:\s*none|visibility:\s*hidden/, 'but stays in the button for screen readers');
  assert.match(css, /\.voice-bar-leave::before\s*\{[^}]*var\(--hb-icon-hangup\)/);
  assert.ok(css.includes('--hb-icon-hangup: url('), 'the hang-up drawing is in the theme');
});

test('in the docked call controls only the duplicate leave button is hidden', () => {
  const css = themeSource('habitat-grafit.theme.css');
  const hidden = css.match(/[^{}]*\.voice-panel-leave,[^{}]*\{[^}]*display:\s*none[^}]*\}/)?.[0] || '';
  assert.match(hidden, /\[data-haven-region="sidebar-footer"\] > \[data-haven-region="voice-controls"\] > \.voice-panel-leave/,
    'only where the voice bar with its own hang-up sits right above');
  assert.doesNotMatch(css.replace(hidden, ''), /\.voice-panel-leave[^{]*\{[^}]*display:\s*none/,
    'the members drawer on a phone keeps its leave button');
});

test('the server banner cannot sit behind message text at full strength', () => {
  const css = themeSource('habitat-grafit.theme.css');
  const rules = css.match(/[^{}]*\.server-banner-(display|img)[^{}]*\{[^}]*\}/g) || [];
  assert.equal(rules.length, 2, 'one rule fades the band out, one dims the picture');
  for (const rule of rules) {
    // Only the default, opaque-header mode: the see-through header modes are a
    // member's own choice to see the banner.
    assert.match(rule, /\.main\.has-banner:not\(\.banner-mode-shaded\):not\(\.banner-mode-minimal\):not\(\.banner-mode-transparent\)/);
    assert.doesNotMatch(rule, /display:\s*none/, 'the banner is toned down, not removed');
  }
  const dim = Number(rules.join('\n').match(/opacity:\s*([\d.]+)/)?.[1]);
  assert.ok(dim > 0 && dim <= 0.35, `the picture is drawn at ${dim}`);
  assert.match(rules.join('\n'), /mask-image:\s*linear-gradient\(to bottom,[^)]*transparent/);
});

test('Grafit Light only dims the default banner picture', () => {
  const selector = themeSource('habitat-grafit.theme.css').match(/(\[data-haven-page="app"\] \.main\.has-banner[^{}]*> \.server-banner-img) \{/)[1];
  const rules = themeSource('habitat-grafit-light.theme.css').match(/[^{}]*\.server-banner-(?:display|img)[^{}]*\{[^}]*\}/g);
  assert.equal(rules.length, 1);
  assert.ok(rules[0].trim().startsWith(selector));
  const alpha = Number(rules[0].match(/opacity:\s*([.\d]+)/)[1]);
  assert.ok(alpha > 0 && alpha <= .14);
});

test('the default profile geometry and action row leave member themes and hover previews alone', () => {
  const theme = themeSource('habitat-grafit.theme.css');
  const section = theme.slice(theme.indexOf('/* Both kinds of default card'), theme.indexOf('/* ── Voice'));
  const rules = [...section.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
  assert.ok(rules.length >= 9);
  for (const [, selector] of rules) assert.match(selector, /\.profile-popup:not\(\.has-profile-theme/);
  assert.match(section, /\.profile-popup-banner \{ height: 6rem/);
  assert.match(section, /--face-size: 5rem[\s\S]*?margin-block-start: calc\(var\(--face-size\) \/ -2\)/);
  assert.match(section, /:not\(\.has-profile-theme\):not\(\.profile-popup-hover\) \.profile-popup-actions/);
  // A translated action can wrap with its recipient at larger text sizes.
  assert.match(section, /\.profile-popup-action-btn\.profile-dm-btn \{\s*flex: 1 0 100%;[^}]*white-space: normal;/);
  assert.match(section, /\.profile-popup-action-btn\[hidden\] \{ display: none; \}/);
});

test('Grafit maps interface glyphs and replaces unknown font codepoints in either stylesheet order', () => {
  const css = icons.block();
  const decoration = new Set(['fa-church', 'fa-dove', 'fa-khanda', 'fa-rainbow']);
  for (const [name] of Object.values(HavenGlyphs.ICON_MAP)) {
    if (!decoration.has(name)) assert.ok(icons.GLYPHS[name], name);
  }
  assert.match(css, /:root \.haven-glyph\[class\*="fa-"\]::before \{ content: ""; \}/);
  assert.match(css, /mask: var\(--hb-icon, var\(--hb-icon-dot\)\)/);
  for (const [glyph, drawing] of Object.entries({ '📞': 'call', '🪙': 'coin', '🎲': 'dice', '⏳': 'clock' })) {
    const [name, modifier] = HavenGlyphs.ICON_MAP[glyph];
    assert.equal(icons.GLYPHS[name], drawing);
    assert.equal(modifier, undefined);
  }
  assert.doesNotMatch(HavenGlyphs.CSS, /fa-spin|@keyframes|infinite/);
});

test('small slots gain stroke weight while the selected controls keep their own silhouettes', () => {
  const css = icons.block();
  for (const name of ['lock', 'voice', 'search', 'chevron-down', 'gear']) {
    assert.ok(css.includes(`--hb-icon-${name}: var(--hb-icon-${name}-sm);`));
    assert.match(css.split(`--hb-icon-${name}-sm: url(`)[1].split('");')[0], /stroke-width='2\.25'/);
  }
  for (const name of ['home', 'forum', 'habitat', 'members', 'at', 'user', 'bell']) {
    assert.ok(css.includes(`--hb-icon-${name}-on: url(`));
    assert.ok(css.includes(`[aria-pressed="true"]) > [data-habitat-mark="${name}"] { --hb-mark-image: var(--hb-icon-${name}-on);`));
  }
  assert.match(css, /\[aria-controls="dm-pane"\]\[aria-selected="true"\] > \[data-habitat-mark\] \{ --hb-mark-image: var\(--hb-icon-habitat-on\)/);
});

test('the account bar and voice marks share one stroke weight and slashes cut a clean channel', () => {
  // A heavier gear and small-slot mute marks looked bolder than their neighbours in the account bar and room list.
  for (const name of ['at', 'mic', 'mic-off', 'headphones', 'headphones-off', 'gear']) {
    assert.equal(typeof icons.ICONS[name], 'string', `${name} is one drawing with no heavier second stroke`);
    const strokes = [...icons.svg(name).matchAll(/stroke-width='([\d.]+)'/g)].map(match => match[1]);
    assert.equal(strokes[0], '1.75', name);
  }
  for (const name of ['mic-off', 'headphones-off', 'bell-off', 'eye-off']) {
    const svg = icons.svg(name);
    assert.match(svg, /<mask id='gap'>.*stroke='black' stroke-width='2\.125' stroke-linecap='butt'\/><\/mask>/, name);
    assert.match(svg, /mask='url\(%23gap\)'\/><path d='M4\.5 4\.5l15 15'\/><\/svg>$/, `${name} draws its slash over the cut drawing`);
  }
  assert.equal(icons.GLYPHS['fa-ear-deaf'], 'headphones-off');
  const css = icons.block();
  assert.ok(css.includes('--hb-icon-headphones-off: url('));
  assert.ok(!css.includes('.cvu-mic, .cvu-deafen, .voice-status-icon {'), 'voice marks keep the regular weight');
});

test('Messages carries the Habitat mark: solid on the rail in every state, outline then solid on the drawer tab', () => {
  // A lone speech bubble on a grey circle read as a comment button. The mark is a house-shaped bubble with typing dots.
  const css = icons.block();
  assert.match(css, /\[data-habitat-inbox\] > svg \{ background: currentColor; mask: var\(--hb-icon-habitat-on\) center \/ contain no-repeat; \}/);
  assert.doesNotMatch(css, /\[data-habitat-inbox\][^{]*\{[^}]*--hb-icon-forum/);
  assert.match(css, /\[aria-controls="dm-pane"\] > \[data-habitat-mark\] \{ --hb-mark-image: var\(--hb-icon-habitat\); \}/);
  const solid = decodeURIComponent(css.split('--hb-icon-habitat-on: url("data:image/svg+xml,')[1].split('");')[0]);
  assert.match(solid, /fill-rule='evenodd'/);
  assert.equal((solid.match(/a1\.2 1\.2 0 1 0 2\.4 0/g) || []).length, 3, 'three dots are cut out of the silhouette');
  const { CSS: layout } = require('../plugins/HabitatLayout.plugin.js');
  assert.match(layout, /\[data-habitat-inbox\] svg \{ width: 1\.75rem; height: 1\.75rem; \}/);
  assert.match(layout, /\[data-habitat-inbox\] \{ color: var\(--text-primary\); border: 0; \}/);
});
