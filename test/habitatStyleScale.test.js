'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { CSS: layout } = require('../plugins/HabitatLayout.plugin.js');

const theme = fs.readFileSync(path.join(__dirname, '../themes/habitat-grafit.theme.css'), 'utf8');
const tile = '[data-habitat-call-stage] :is(.voice-user-item, .webcam-tile, .screen-share-tile)';
const talking = '[data-habitat-call-stage] .voice-user-item.talking';
const inbox = '[data-haven-page="app"] [data-habitat-inbox][aria-pressed="true"]';
const banner = '[data-haven-page="app"] .main.has-banner:not(.banner-mode-shaded):not(.banner-mode-minimal):not(.banner-mode-transparent) > .server-banner-display';

// The icon generator owns the artwork between these markers. Rules after it still count.
function declarations(css) {
  const source = css.replace(/\/\* HABITAT-ICONS:START[\s\S]*?\/\* HABITAT-ICONS:END \*\//g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '');
  const result = [];
  for (const [, selector, body] of source.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    for (const [, property, value] of body.matchAll(/(?:^|;)\s*([\w-]+)\s*:\s*([^;]+)/g)) {
      result.push({ selector: selector.trim().replace(/\s+/g, ' '), property, value: value.trim() });
    }
  }
  return result;
}

const grafitRules = declarations(theme);
const light = fs.readFileSync(path.join(__dirname, '../themes/habitat-grafit-light.theme.css'), 'utf8');
const lightRules = declarations(light.replace(/^@import[^;]+;/m, ''));
const layoutRules = declarations(layout);
const sources = [['Grafit', grafitRules], ['layout', layoutRules], ['Grafit light', lightRules]];

test('presence size, cutout and centre follow the round avatar box across sizes', () => {
  const artwork = grafitRules.find(r => r.property === 'background-image' && r.value === 'var(--hb-face)');
  assert.ok(artwork.selector.includes('[data-habitat-avatar-id] > [data-habitat-face-art]:not(:has(> img))'),
    'a call participant without account artwork keeps a visible initial');
  const value = property => grafitRules.find(r => r.selector === ':root' && r.property === property)?.value;
  function atWidth(token, width) {
    const parts = value(token)?.match(/^clamp\(([.\d]+)rem, ([.\d]+)cqi, ([.\d]+)rem\)$/);
    assert.ok(parts, token + ' scales against the avatar container');
    return Math.max(Number(parts[1]) * 16, Math.min(width * Number(parts[2]) / 100, Number(parts[3]) * 16));
  }
  for (const [width, size, ring] of [[24, 7, 1.5], [28, 7, 1.75], [32, 8, 2], [40, 10, 2.5],
    [72, 18, 4], [80, 20, 4], [120, 24, 4]]) {
    assert.equal(atWidth('--hb-presence-size', width), size);
    assert.equal(atWidth('--hb-presence-ring', width), ring);
  }
  const rounded = grafitRules.find(r => r.property === '--hb-presence-center' && r.value !== '100%');
  assert.ok(Math.abs(parseFloat(rounded.value) / 100 - (1 + Math.SQRT1_2) / 2) < .00001);
  for (const surface of ['.user-avatar-wrapper', '.profile-popup-avatar-wrapper', '.dm-pip-avatar-wrap',
    '.aml-avatar-wrap', '[data-habitat-account-portrait]', '[data-habitat-portrait]']) {
    assert.ok(rounded.selector.includes(surface));
  }
  for (const [property, v] of [['overflow', 'visible'], ['container-type', 'inline-size'], ['isolation', 'isolate']]) {
    assert.ok(grafitRules.some(r => r.selector === rounded.selector && r.property === property && r.value === v));
  }
  // Every avatar is a circle, so one centre serves every surface and no shape overrides it.
  for (const [name, rules] of sources) {
    const centres = rules.filter(r => r.property === '--hb-presence-center');
    assert.ok(centres.every(r => r.value === rounded.value), name + ' sets only the circle centre');
  }
  const cutout = grafitRules.find(r => r.property === '--cutout-radius');
  assert.equal(cutout.value, 'calc(var(--hb-presence-size) / 2 + var(--hb-presence-ring))');
  for (const layer of ['.pfp-border', '.profile-popup-avatar', '.user-item-avatar', '.dm-pip-avatar-face',
    '.aml-avatar', '[data-habitat-face-art]', '#user-bar-face']) assert.ok(cutout.selector.includes(layer));
  assert.ok(grafitRules.some(r => r.selector === cutout.selector && r.property === 'mask-image' && /transparent var\(--cutout-radius\)/.test(r.value)));
  const positioned = grafitRules.find(r => r.property === 'inset' && r.value.includes('var(--hb-presence-center)'));
  assert.ok(grafitRules.some(r => r.selector === positioned.selector && r.property === 'z-index' && Number(r.value) > 0));
  assert.ok(grafitRules.some(r => r.selector === positioned.selector && r.property === 'translate' && r.value === '-50% -50%'));
});

test('presence cutouts scale within the dot on every status surface', () => {
  for (const [state, property, shape] of [
    ['away', 'mask-image', 'radial-gradient(circle farthest-side at 26% 24%, transparent 49%, currentColor 52%)'],
    ['dnd', 'mask', 'linear-gradient(currentColor 0 0), linear-gradient(currentColor 0 0) center / 56% 22% no-repeat'],
    ['dnd', 'mask-composite', 'exclude'],
    ['offline', 'mask-image', 'radial-gradient(circle, transparent 30%, currentColor 36%)'],
  ]) {
    const rule = grafitRules.find(r => r.property === property && r.selector.includes(':is(.' + state + ', .'));
    assert.equal(rule?.value, shape);
    for (const surface of ['.user-status-dot', '.profile-popup-status-dot', '.dm-pip-status-dot', '.aml-status-dot',
      '.habitat-presence-dot', '#user-status-dot', '.mention-presence-dot', '.online-overlay-status-dot']) {
      assert.ok(rule.selector.includes(surface), surface);
    }
    assert.ok(rule.selector.includes('.aml-' + state));
    if (state === 'offline') assert.ok(rule.selector.includes('.invisible'));
  }
});

const textSizes = {
  '--hb-text-xs': '.75rem', '--hb-text-sm': '.875rem', '--hb-text-md': '1rem',
  '--hb-text-lg': '1.125rem', '--hb-text-xl': '1.5rem', '--hb-text-2xl': '2rem',
  '--hb-text-display': 'clamp(1.625rem, 3vw, 2.25rem)',
};

test('the layout supplies the shared scale once with zero specificity', () => {
  const tokens = ['--radius-sm', '--radius', '--hb-radius-lg', '--hb-radius-xl', '--hb-radius-pill',
    '--hb-shadow-ink', '--hb-elev-raised', '--hb-elev-popover', '--hb-elev-dialog', '--hb-ring-hairline', '--hb-ring-speaking',
    '--hb-scrim', '--hb-media-surface', '--hb-media-plate', '--hb-media-plate-hover', '--hb-on-media',
    '--hb-on-media-fill', '--hb-ease', '--hb-fast', '--hb-base', ...Object.keys(textSizes)];
  for (const property of tokens) {
    const values = rules => rules.filter(rule => rule.property === property);
    const grafit = values(grafitRules);
    assert.equal(grafit.length, 1, property);
    assert.equal(grafit[0].selector, ':root', property);
    if (property in textSizes) assert.equal(grafit[0].value, textSizes[property], property);
    assert.deepEqual(values(layoutRules), [{ ...grafit[0], selector: ':where(:root)' }], property);
  }
});

test('Grafit Light sets its stage backdrop and inherits the media, type, geometry and motion scales', () => {
  assert.deepEqual(lightRules.filter(rule => rule.property === '--hb-stage-surface'),
    [{ selector: ':root', property: '--hb-stage-surface', value: 'var(--bg-tertiary)' }]);
  for (const { property } of lightRules) {
    if (property === '--hb-stage-surface') continue;
    assert.doesNotMatch(property, /^--(?:hb-(?:scrim|media-|on-media|radius-|text-|ease|fast|base|stage-|msg-text|composer-text|channel-|member-|search-)|radius|font-|transition)/);
  }
});

test('channel settings keeps the page beside navigation at tablet width and stacks it on phones', () => {
  const box = layoutRules.filter(rule => rule.selector === '#habitat-channel-settings > [role="dialog"]');
  const cap = box.find(rule => rule.property === 'width' && rule.value.startsWith('min(')).value;
  const [, maxRem, gutterRem] = cap.match(/^min\(([.\d]+)rem, calc\(100% - ([.\d]+)rem\)\)$/);
  const phone = layout.match(/@media \(max-width: (\d+)px\) \{\s*#habitat-channel-settings > \[role="dialog"\] \{([^}]+)\}/);
  assert.match(phone[2], /grid-template: auto auto minmax\(0, 1fr\) \/ minmax\(0, 1fr\); width: 100%/);
  assert.ok(box.some(rule => rule.property === 'grid-template' && rule.value.endsWith('/ 13rem minmax(0, 1fr)')));
  for (const [width, expected] of [[1440, 928], [800, 768], [375, 375]]) {
    const outer = width <= Number(phone[1]) ? width : Math.min(Number(maxRem) * 16, width - Number(gutterRem) * 16);
    assert.equal(outer, expected);
  }
  assert.ok(grafitRules.some(rule => rule.selector === '#habitat-channel-settings #channel-functions-panel'
    && rule.property === 'overflow' && rule.value === 'auto'));
});

test('channel dialogs, Haven prompts and auth use the same field and action measurements', () => {
  const field = '[data-habitat-dialog] :is(input[type="text"], select, input[type="number"])';
  for (const [rules, root, fieldSelector, buttons] of [
    [layoutRules, ':where(:root)', field, ['[data-habitat-dialog] footer button']],
    [grafitRules, ':root', '.modal-prompt .modal-input', ['.modal-actions, .modal-footer', '.auth-form .btn-primary']],
  ]) {
    const has = (selector, property, value) => assert.ok(rules.some(r => r.selector.includes(selector)
      && r.property === property && r.value === value), selector + ' ' + property + ': ' + value);
    has(root, '--hb-field-h', '2.5rem');
    has(root, '--hb-field-radius', 'var(--radius)');
    has(root, '--hb-field-size', 'var(--hb-text-sm)');
    has(root, '--hb-btn-h', '2.5rem');
    has(root, '--hb-btn-radius', 'var(--radius-sm)');
    has(root, '--hb-btn-font', '500 var(--hb-text-sm)/1.25 var(--font-main)');
    has(fieldSelector, '--hb-field-edge', 'var(--border-light)');
    has(fieldSelector, 'border', '.0625rem solid var(--hb-field-edge)');
    has(fieldSelector, 'min-height', 'var(--hb-field-h)');
    has(fieldSelector, 'border-radius', 'var(--hb-field-radius)');
    has(fieldSelector, 'font-size', 'var(--hb-field-size)');
    for (const button of buttons) {
      has(button, 'min-height', 'var(--hb-btn-h)');
      has(button, 'border-radius', 'var(--hb-btn-radius)');
      has(button, 'font', 'var(--hb-btn-font)');
    }
  }
  for (const css of [layout, theme]) {
    assert.match(css, /@media \(pointer: coarse\) \{\s*(?::root|:where\(:root\)) \{ --hb-field-size: var\(--hb-text-md\)/);
  }
  assert.match(theme, /#new-channel-template, #new-channel-slowmode, #new-channel-duration\) \{\s*font-size: var\(--hb-field-size\) !important/);
});

test('channel kind cards leave space for the Settings radio mark and fill it from aria-checked', () => {
  const card = '[data-habitat-dialog] [role="radio"]';
  const value = (rules, selector, property) => rules.find(r => r.selector.includes(selector) && r.property === property)?.value;
  for (const property of ['width', 'height', 'padding', 'border', 'border-radius']) {
    assert.equal(value(layoutRules, card + '::after', property), value(grafitRules, '.density-btn::before', property), property);
  }
  assert.ok(parseFloat(value(layoutRules, card, 'padding-inline-end')) >=
    parseFloat(value(layoutRules, card + '::after', 'inset-inline-end')) + parseFloat(value(layoutRules, card + '::after', 'width')) + .25);
  assert.equal(value(layoutRules, card + '[aria-checked="true"]::after', 'background'),
    value(grafitRules, '.density-btn.active::before', 'background'));
});

const radii = new Set(['var(--hb-field-radius)', 'var(--hb-btn-radius)', '0', 'inherit', '50%', 'var(--radius-sm)', 'var(--radius)',
  'var(--hb-radius-lg)', 'var(--hb-radius-xl)', 'var(--hb-radius-pill)',
  // The phone profile sheet meets the bottom edge of the viewport.
  'var(--hb-radius-xl) var(--hb-radius-xl) 0 0']);

const shadows = new Set(['none', 'var(--hb-elev-raised)', 'var(--hb-elev-popover)', 'var(--hb-elev-dialog)',
  'var(--hb-ring-hairline)', 'var(--hb-ring-speaking)', 'var(--hb-ring-speaking, inset 0 0 0 .125rem var(--success))']);

// These outlines identify the member speaking.
const rings = new Map([
  ['[data-haven-page="app"] .channel-voice-user.talking::before', '0 0 0 .1875rem color-mix(in srgb, var(--success) 28%, transparent)'],
  ['html[data-habitat-layout] #channel-list .channel-voice-user.talking [data-habitat-face]::before', '0 0 0 .125rem var(--success)'],
]);

for (const [name, rules] of sources) {
  test(name + ' uses the corner, shadow, motion and colour scales', () => {
    for (const { selector, property, value } of rules) {
      const label = name + ' ' + selector + ' { ' + property + ': ' + value + ' }';
      if (property === 'border-radius') assert.ok(radii.has(value), label);
      if (property === 'box-shadow') assert.ok(shadows.has(value) || rings.get(selector) === value, label);
      if (['transition', 'transition-property'].includes(property) && value !== 'none') {
        for (const item of value.split(/,(?![^()]*\))/)) {
          assert.match(item.trim(), /^(?:opacity|translate|scale|rotate)(?:\s|$)/, label);
        }
      }
      if (selector === (name === 'layout' ? ':where(:root)' : ':root')) continue;
      // Only the alpha of these black banner mask stops affects the picture.
      if (name !== 'Grafit light' && selector === banner && ['mask-image', '-webkit-mask-image'].includes(property)) {
        assert.equal(value, 'linear-gradient(to bottom, #000 0%, #000 30%, transparent 90%)', label);
        continue;
      }
      assert.doesNotMatch(value, /#[\da-f]{3,8}\b|\brgba?\s*\(/i, label);
    }
  });
}

test('the stage and pressed Messages button keep one owner in either stylesheet order', () => {
  const all = [...layoutRules, ...grafitRules];
  function values(selector, property) {
    return all.filter(rule => rule.selector === selector && rule.property === property).map(rule => rule.value);
  }
  assert.deepEqual(values(tile, 'border-radius'), ['var(--radius)']);
  assert.deepEqual(values(tile, 'box-shadow'), ['none']);
  assert.deepEqual(values('[data-habitat-call-stage] :is(.webcam-tile, .screen-share-tile)', 'box-shadow'), []);
  assert.deepEqual(values(talking, 'box-shadow'), ['var(--hb-ring-speaking, inset 0 0 0 .125rem var(--success))']);
  assert.deepEqual(values(talking, 'outline'), []);
  assert.deepEqual(values(inbox, 'border-radius'), ['var(--hb-radius-lg)']);
  assert.deepEqual(values('[data-haven-page="app"] .server-icon:hover, [data-haven-page="app"] .server-icon.active', 'border-radius'),
    values(inbox, 'border-radius'));
});

const app = '[data-haven-page="app"] ';
const habitat = 'html[data-habitat-layout] ';
const stage = '[data-habitat-call-stage] ';
const composer = app + '[data-haven-region="composer"]';
const scaled = ':root[data-text-size]:not([data-text-size="100"]):not([data-density="compact"]) ';
const body = app + ':is(.message-content, .thread-msg-content)';

// Each exception belongs to a specific selector, including sizes used in font shorthands.
const sizeExceptions = new Map([
  // These characters draw icons, including the close button and the room introduction mark.
  [app + '.welcome-icon', '2.5rem'],
  ['#voice-settings-panel [data-habitat-call-settings-heading] button', '1.25rem'],
  // Initials follow the diameter of their face, including the focused and responsive stage tiles.
  ['[data-habitat-face] > [data-habitat-face-art]', '45cqi'], ['[data-habitat-call-avatar]', '1.25rem'],
  [stage + '[data-habitat-call-avatar]', 'clamp(1rem, calc(var(--hb-tile-h, 9rem) * .15), 2.25rem)'],
  [stage + '.voice-user-item[data-habitat-focused] [data-habitat-call-avatar]', '2.25rem'],
  // Conversation type follows the member's density and text-size settings.
  [':is(.message-content, .thread-msg-content) .inline-code', '.875em'],
  ['html ' + body, 'calc(var(--hb-msg-text) * var(--msg-text-scale, 1))'],
  ['html:root[data-text-size]:not([data-text-size="100"]) ' + app + ':is(.message-content, .thread-msg-content, .thread-panel .thread-topic-body)', 'calc(var(--hb-msg-text) * var(--msg-text-scale, 1))'],
  [scaled + composer + ' > textarea', 'calc(var(--hb-composer-text) * var(--msg-text-scale, 1))'],
]);

// Match the entire declaration so another inset on the same surface still gets checked.
const spacingExceptions = [
  ['[data-habitat-dialog-panel]', 'padding-bottom', 'max(1rem, env(safe-area-inset-bottom))'],
  // Frames, the history illustration, crop handles and overlapping faces need clearance.
  // A stream offer has a wider target than the compact status pill.
  [stage + '.voice-user-item[data-habitat-offer] .voice-stream-badge.live', 'padding', '0 .875rem'],
  [stage + '.screen-share-tile-label[data-habitat-live]::before', 'padding', '0 .375rem'],
  [habitat + '#channel-list :is(.cvu-live[data-habitat-live], [data-habitat-self-live])', 'padding', '0 .375rem'],
  ['#border-crop-modal .border-crop-stage', 'padding', '2.5rem'],
  // Text clears adjacent icons, the drawer close button and the sound visibility control.
  ['[data-habitat-entry] > span + input[type="text"]', 'padding-inline-start', '2.5rem'],
  [app + '#sound-modal .soundboard-btn .sb-name', 'padding-inline-end', '1.25rem'],
  // The settings reading column and window controls share responsive insets.
  ['#settings-modal .settings-header', 'padding', '2.5rem 1rem .75rem var(--nav-inset)'],
  ['#settings-modal .settings-body', 'padding', '2.5rem var(--close-clearance) 3rem var(--page-inset)'],
];

test('room participants align with channels and DM rows have room for a face and status', () => {
  const value = (selector, property) => grafitRules.find(r => r.selector === selector && r.property === property)?.value;
  assert.equal(value(':root', '--hb-channel-mark'), '1.25rem');
  const mark = 'var(--hb-channel-mark)';
  for (const selector of [app + '.channel-hash', '.channel-item[data-habitat-room-row] .channel-hash',
    app + '.private-channel:not(.sub-channel-item, .dm-item) > .channel-hash']) {
    assert.equal(value(selector, 'width'), mark);
    assert.equal(value(selector, 'height'), mark);
  }
  assert.equal(value(app + '.channel-item', 'height'), 'var(--hb-channel-height)');
  assert.equal(value(app + '.channel-item', 'gap'), '.5rem');
  const dmFace = [app + '.dm-item > [data-habitat-dm-avatar]', app + '[data-habitat-dm-avatar] > [data-habitat-face]',
    app + '#dm-list .dm-item > .channel-hash'].join(', ');
  for (const property of ['height', 'width']) assert.equal(value(dmFace, property), '2rem');
  assert.equal(value(app + '#dm-list .dm-item', 'height'), '2.625rem');
  assert.equal(value(app + '#dm-list .dm-item > .channel-name', 'font-weight'), '500');
  assert.equal(value(app + '#dm-list .dm-item > .channel-name', 'font-size'), '1rem');
  assert.equal(value(app + '#dm-list .channel-name[data-habitat-dm-subtitle]::after', 'color'), 'var(--text-muted)');
  assert.equal(value(app + '#dm-list .channel-name[data-habitat-dm-subtitle]::after', 'font'), '400 .75rem/1rem var(--font-main)');
  assert.equal(value('[data-habitat-dm-close]', 'display'), 'none');
  assert.equal(value('.dm-item:is(:hover, :focus-within) > [data-habitat-dm-close]', 'display'), 'inline-grid');
  const heading = app + ':is(#channels-toggle, #dm-toggle-header, #channel-list > .category-label, .dm-category-header)';
  assert.equal(value(heading, 'font'), 'var(--hb-caps-font)');
  assert.equal(value(heading, 'text-transform'), 'uppercase !important');
  assert.equal(value(heading, 'color'), 'var(--hb-caps-ink)');
  assert.equal(value(app + '[data-habitat-dm-home] #dm-toggle-header', 'flex-wrap'), 'wrap');
  assert.equal(value('[data-habitat-dm-title]', 'display'), 'flex');
  assert.equal(value('[data-habitat-dm-title] > .section-label-text', 'white-space'), 'nowrap');
  const tools = '[data-habitat-dm-home] :is(#dm-sort-btn, #organize-dms-btn)';
  assert.equal(value(tools, 'gap'), '0');
  for (const property of ['width', 'height']) {
    assert.equal(value(tools + '::before', property), '1rem');
    assert.equal(value('[data-habitat-dm-home] [data-habitat-new-dm] > svg', property), '1rem');
  }
  assert.equal(value(heading, 'margin-block'), '1rem .25rem');
  assert.match(theme, /@media \(min-width: 769px\) and \(hover: hover\) and \(pointer: fine\)\s*\{\s*\[data-haven-page="app"\] :is\(#channels-toggle, #dm-toggle-header,[^{]*:not\(:hover, :focus-within\) button:not\(\[aria-controls\], \[data-habitat-new-dm\]\) \{\s*opacity: 0 !important;/);
  const roster = habitat + '#channel-list .channel-voice-users';
  assert.equal(value(roster, 'margin'), '0 0 .125rem calc(.5rem + var(--hb-channel-mark) + .5rem)');
  assert.equal(value(roster, 'padding'), '0');
  assert.equal(value(roster, 'border-inline-start'), undefined);
  // The face starts under the room name. A single end inset aligns the rightmost state with the room.
  assert.equal(value(habitat + '#channel-list .channel-voice-user', 'padding'), '0 var(--hb-channel-end) 0 0');
  assert.equal(value(':root', '--hb-channel-end'), '.5rem');
  assert.equal(value(app + '.channel-item', 'padding'), '0 .5rem');
});

test('a resting voice room and its participants keep the end mark inside the row at narrow widths', () => {
  const name = habitat + '#channel-list [data-habitat-voice-name]';
  const value = (selector, property) => grafitRules.find(r => r.selector === selector && r.property === property)?.value;
  assert.equal(value(name, 'min-width'), '0');
  assert.equal(value(name, 'white-space'), 'nowrap');
  assert.equal(value(name, 'overflow'), 'hidden');
  assert.equal(value(name, 'text-overflow'), 'ellipsis');
  for (const property of ['width', 'height']) {
    const marks = app + '.channel-voice-user .cvu-mic, ' + app + '.channel-voice-user .cvu-deafen';
    assert.equal(value(marks, property), value(habitat + '#channel-list [data-habitat-camera-mark]', property));
    assert.equal(value(marks, property), '1rem');
  }
  assert.match(theme.replace(/\/\*[\s\S]*?\*\//g, ''),
    /@media \(hover: hover\) and \(pointer: fine\)\s*\{\s*\.channel-item\[data-habitat-room-row\]:not\(:hover, :focus-within\) > \.channel-more-btn \{\s*position: absolute; inset-inline-end: var\(--hb-channel-end\);/);
});

test('the voice footer preserves push-to-mute and room rows use their own call marks', () => {
  const docked = '[data-haven-region="sidebar-footer"]:has([data-habitat-tools] #voice-mute-btn):has([data-habitat-tools] #voice-deafen-btn)';
  assert.ok(grafitRules.some(r => r.selector.startsWith(docked) && r.selector.includes('.voice-bar-badges:not(:has(.voice-bar-badge-ptm))') &&
    r.selector.endsWith('.voice-bar-badge:not(.voice-bar-badge-ptm)') && r.property === 'display' && r.value === 'none'));
  const footer = app + '[data-haven-region="sidebar-footer"] > [data-haven-region="voice-controls"]';
  assert.ok(grafitRules.some(r => r.selector === footer && r.property === 'gap' && r.value === '.5rem'));
  assert.ok(grafitRules.some(r => r.selector === 'html[data-habitat-in-voice] [data-haven-region="voice-controls"] + [data-haven-region="account"]'
    && r.property === 'border-top' && r.value === '.0625rem solid var(--border)'));
  assert.match(theme, /\.cvu-live\[data-habitat-live\]::after \{\s*content: attr\(data-habitat-live\)/);
  assert.match(theme, /#channel-list \[data-habitat-camera-mark\] \{[^}]*mask: var\(--hb-icon-camera\)/);
  assert.match(theme, /\.channel-item\[data-habitat-room-row\]:has\(> \[data-habitat-limit\]\) > \.channel-voice-indicator \{ display: none;/);
  assert.doesNotMatch(theme, /#channel-list \.channel-voice-user\.talking::after/);
});

test('both room locations reserve the join arrow and keep connected and hover colours', () => {
  const name = '.channel-item[data-habitat-room-row] .channel-name';
  const value = (selector, property) => grafitRules.find(r => r.selector.split(', ').includes(selector) && r.property === property)?.value;
  assert.equal(value(name, 'position'), 'relative');
  assert.equal(value(name + '::after', 'position'), 'absolute');
  assert.equal(value(name + '::after', 'opacity'), '0');
  assert.doesNotMatch(theme, /@media \(hover: none\)\s*\{[^}]*room-row[^}]*channel-name::after/);
  assert.match(theme, /\[data-voice-connected\] \.channel-name::after \{[^}]*--hb-icon-check[^}]*opacity: 1/);
  assert.equal(value(name + '::after', 'inset-inline-end'), '0');
  assert.ok(parseFloat(value(name, 'padding-inline-end')) > parseFloat(value(name + '::after', 'width')));
  assert.equal(value(app + '#channel-list [data-habitat-room-row][data-voice-connected] > .channel-hash', 'color'), 'var(--success)');
  assert.equal(value(app + '#channel-list .channel-item[data-code]:hover', 'background'), 'var(--bg-hover)');
  const emptySection = '[data-habitat-voice-section]:has(> [data-habitat-rooms]:empty)';
  assert.ok(layoutRules.some(r => r.selector.includes('#channel-list > [data-habitat-room-row] ~ ' + emptySection)
    && r.property === 'display' && r.value === 'none'), 'the spare heading and toggle disappear when every room is filed');
});

test('the composer and grouped messages share the density gutter and reserve the typing line', () => {
  const has = (selector, property, value) => assert.ok(grafitRules.some(r =>
    r.selector === selector && r.property === property && r.value === value), selector + ' ' + property);
  has('#message-area', '--msg-gutter', 'calc(var(--msg-pad-x) + var(--msg-avatar) + var(--msg-gap))');
  has('#message-area', '--hb-text-column', 'calc(var(--hb-feed-inset) + var(--msg-gutter))');
  has('#messages > .message-compact', 'padding-inline', 'var(--hb-text-column) var(--hb-feed-inset)');
  has('#messages > .message-compact.msg-selected', 'padding-bottom', 'var(--hb-followup-end, .0625rem) !important');
  has('#messages > .message-compact.msg-selected .compact-time', 'display', 'block !important');
  has('#typing-indicator', 'flex', '0 0 calc(1.5rem + var(--hb-safe-bottom))');
  has('#typing-indicator', 'order', '1');
  has('#typing-indicator', 'padding', '0 var(--hb-feed-inset) var(--hb-safe-bottom) var(--hb-text-column)');
  has('#typing-indicator:not(:empty)::before', 'mask', 'var(--hb-icon-more) center / contain no-repeat');
  has('#typing-indicator:not(:empty)::before', 'content', "''");
  has('#message-input-area', 'grid-template-columns', 'var(--msg-gutter) minmax(0, 1fr) auto auto fit-content(40%) auto');
  has('#message-input-area', 'margin', '0 var(--hb-feed-inset)');
  has('#message-input-area', 'border-radius', 'var(--radius)');
  has('#message-input-area > textarea', 'grid-column', '2');
  has('#message-input-area > textarea', 'padding', 'calc((2.75rem - 1.375rem) / 2) 0');
  has('#message-input-area > textarea', 'line-height', '1.375');
  has('#message-input-area > .btn-composer-plus', 'grid-column', '1');
  has('#message-input-area > #gif-btn', 'grid-column', '3');
  has('#message-input-area > #habitat-sticker-btn', 'grid-column', '4');
  has('#message-input-area > #habitat-sticker-btn::before', 'mask', 'var(--hb-icon-sticker) center / contain no-repeat');
  has('#message-input-area > #emoji-btn', 'grid-column', '5');
  has('#message-input-area > #send-btn', 'grid-column', '6');
  const cozy = 'html:not([data-density="compact"], [data-density="spacious"]) :is(#message-area, .density-sample)';
  has(cozy, '--msg-avatar', '2.5rem');
  has(cozy, '--msg-gap', '1rem');
});

test('the attachment stack joins visible bars, names each card and keeps its actions available on touch and focus', () => {
  const bar = '#message-area > :is(#reply-bar, #image-queue-bar, #tag-queue-bar, #tag-frequent-bar, #upload-progress-bar, #read-only-note)';
  const shown = ':not([hidden], [style*="display:none"], [style*="display: none"])';
  const corner = (selector, value) => ['border-start-start-radius', 'border-start-end-radius'].every(property =>
    grafitRules.some(rule => rule.selector.includes(selector) && rule.property === property && rule.value === value));
  assert.ok(corner(bar, 'var(--radius)'));
  assert.ok(corner(bar + shown + ' ~ #message-input-area', '0'));
  assert.match(theme, /#image-queue-bar > :is\(\.image-queue-thumb, \.file-queue-chip\) \{[^}]+width: min\(13\.5rem, 100%, 32dvh\);[^}]+aspect-ratio: 1;/);
  assert.match(theme, /#image-queue-bar \.image-queue-thumb::before \{ content: attr\(title\);/);
  assert.match(theme, /@media \(hover: hover\) and \(pointer: fine\) \{\s*#image-queue-bar > :not\(:hover, :focus-within\)/);
  assert.match(theme, /@media \(pointer: coarse\) \{\s*#image-queue-bar :is\(\.image-queue-remove, \.image-queue-spoiler\) \{ width: 2\.75rem; height: 2\.75rem;/);
  assert.match(theme, /#message-input-area:not\(\.media-only\):has\(> #message-input:placeholder-shown\)/);
  assert.match(theme, /#image-queue-bar:not\(:empty\) ~ #message-input-area > #send-btn:not\(:hover\) \{ color: var\(--accent\);/);
  assert.match(theme, /#message-area:has\(> \[data-habitat-call-stage\]\[data-habitat-voice-room\]\) > :is\(#typing-indicator, \[data-habitat-slowmode\]:not\(\[hidden\]\)\) \{ display: none;/);
});

test('the member list has a desktop width and one row height across pointer types', () => {
  assert.match(theme, /@media \(min-width: 901px\) \{\s*\[data-haven-page="app"\] \[data-haven-region="context-sidebar"\] \{ --right-width: 15rem;/);
  assert.deepEqual(grafitRules.filter(rule => rule.property === '--hb-member-height').map(rule => rule.value), ['2.75rem']);
  assert.match(theme, /\[data-haven-region="member-list"\] \.user-item \{\s*height: var\(--hb-member-height\)/);
  const row = grafitRules.filter(rule => rule.selector === app + '[data-haven-region="member-list"] .user-item');
  assert.ok(row.some(rule => rule.property === 'border-radius' && rule.value === 'var(--radius-sm)'));
  assert.match(theme, /\[data-haven-region="member-list"\] \.user-item \{[^}]*padding: \.5rem;/);
  assert.match(theme, /:is\(\.user-avatar-wrapper, \.user-item-avatar, \.user-item-avatar-img\) \{\s*width: 2rem;\s*height: 2rem;/);
  assert.match(theme, /\[data-haven-region="member-list"\] \.user-item-name \{\s*font-size: 1rem;\s*font-weight: 500;/);
  assert.match(theme, /\[data-haven-region="member-list"\] \.user-group-label \{[^}]*margin-block: 1\.5rem \.25rem;[^}]*color: var\(--hb-caps-ink\);[^}]*font: var\(--hb-caps-font\); letter-spacing: var\(--hb-caps-track\);[^}]*text-transform: uppercase;/);
  assert.match(theme, /#online-users \.user-item-sub :is\(\.user-status-text, \.user-activity\) \{ font-size: var\(--hb-text-xs\)/);
});

// Split shorthand components at the top level so spaces and division inside calculations stay intact.
function components(value) {
  const result = [];
  let part = '';
  let depth = 0;
  for (const char of value) {
    if (!depth && (/\s/.test(char) || char === '/')) {
      if (part) result.push(part);
      part = '';
      if (char === '/') result.push(char);
    } else {
      part += char;
      if (char === '(') depth++;
      if (char === ')') depth--;
    }
  }
  if (part) result.push(part);
  return result;
}

const weights = new Set(['400', '500', '600', '700']);
const sizes = new Set(['0', 'inherit', ...Object.values(textSizes).filter(size => size.endsWith('rem'))]);
const spaces = new Set(['0', 'auto', '.125rem', '.25rem', '.5rem', '.75rem', '1rem', '1.5rem', '2rem', '3rem']);

for (const [name, rules] of sources) {
  test(name + ' uses the type scale for sizes and weights, including font shorthands', () => {
    for (const { selector, property, value } of rules) {
      const label = selector + ' { ' + property + ': ' + value + ' }';
      let size = value.replace(/\s*!important$/, '');
      if (property === 'font-weight') {
        // A font-face descriptor advertises the axes in the bundled files.
        if (selector === '@font-face') assert.ok(['300 900', '200 800'].includes(size), label);
        else assert.ok(weights.has(size), label);
        continue;
      }
      if (property === 'font') {
        if (size === 'inherit') continue;
        const parts = components(size);
        if (/^\d+$/.test(parts[0]) && parts[0] !== '0') assert.ok(weights.has(parts.shift()), label);
        size = parts[0];
      } else if (property !== 'font-size') continue;
      assert.ok(sizes.has(size.replace(/^0\./, '.')) || /^var\(--[\w-]+\)$/.test(size)
        || sizeExceptions.get(selector) === size, label);
    }
  });

  test(name + ' uses the spacing scale for every padding, margin and gap component', () => {
    for (const { selector, property, value } of rules) {
      if (!/^(?:(?:padding|margin)(?:-[\w-]+)?|(?:row-|column-)?gap)$/.test(property)) continue;
      const spacing = value.replace(/\s*!important$/, '');
      if (spacingExceptions.some(([s, p, v]) => s === selector && p === property && v === spacing)) continue;
      for (const part of components(spacing)) {
        assert.ok(spaces.has(part.replace(/^0\./, '.')) || /^(?:var|calc|env)\(.+\)$/.test(part),
          selector + ' { ' + property + ': ' + value + ' }');
      }
    }
  });
}

test('room rows, name plates and the account bar draw one muted mic and one deafened headphones', () => {
  // Haven lays a thin red line over the plain icon at different widths in each place; members read them as different states.
  const value = (selector, property) => grafitRules.find(r => r.selector === selector && r.property === property)?.value;
  const row = app + '.channel-voice-user ';
  assert.equal(value(row + '.cvu-mic', '--hb-voice-mark'), 'var(--hb-icon-mic-off)');
  assert.equal(value(row + '.cvu-deafen', '--hb-voice-mark'), 'var(--hb-icon-headphones-off)');
  const marks = row + '.cvu-mic, ' + row + '.cvu-deafen';
  assert.equal(value(marks, 'mask'), 'var(--hb-voice-mark) center / contain no-repeat', 'the span itself carries the drawing, whatever Glyphs puts inside');
  assert.equal(value(marks, 'color'), 'var(--text-muted)');
  assert.equal(value(marks, 'font-size'), '0');
  assert.equal(value(row + ':is(.cvu-mic, .cvu-deafen) > *, ' + row + ':is(.cvu-mic, .cvu-deafen)::after', 'display'), 'none');
  // The row gap is the space between the two marks; picture and name add their own quarter.
  assert.equal(value(habitat + '#channel-list .channel-voice-user', 'gap'), '.25rem');
  assert.equal(value(habitat + '#channel-list .channel-voice-user > [data-habitat-face]', 'margin-inline-end'), '.25rem');
  assert.equal(value(habitat + '#channel-list [data-habitat-voice-name]', 'margin-inline-end'), '.25rem');
  assert.equal(value(app + '#voice-mute-btn.muted > .haven-glyph::before', '--hb-icon'), 'var(--hb-icon-mic-off)');
  assert.equal(value(app + '#voice-deafen-btn.muted > .haven-glyph::before', '--hb-icon'), 'var(--hb-icon-headphones-off)');
  const deafened = grafitRules.filter(r => /#voice-deafen-btn(-header)?\.muted|voice-status-icon\.is-deafened/.test(r.selector) && /^--hb-(call-icon|status-mark|sheet-mark|icon)$/.test(r.property));
  assert.ok(deafened.length >= 4);
  for (const rule of deafened) assert.equal(rule.value, 'var(--hb-icon-headphones-off)', rule.selector);
  assert.equal(value('[data-habitat-call-stage] .voice-user-item .voice-status-icons', 'gap'), '.25rem');
  // The heavier small-slot strokes made these marks look bold; they keep the regular weight.
  assert.ok(!theme.includes('.cvu-mic, .cvu-deafen, .voice-status-icon {'));
});

test('the account bar holds four equal controls on one centre line', () => {
  // Mentions, mute, deafen and settings: one 2rem box and one 1.25rem drawing each, as Discord's account panel.
  const value = (rules, selector, property) => rules.find(r => r.selector === selector && r.property === property)?.value;
  const mentions = habitat + '[data-haven-region="account"] > #mentions-btn';
  const tool = habitat + '[data-habitat-tools] > button';
  assert.equal(value(grafitRules, mentions, 'width'), 'var(--hb-account-control)');
  assert.equal(value(grafitRules, mentions, 'height'), 'var(--hb-account-control)');
  assert.equal(value(layoutRules, tool, 'width'), 'var(--hb-account-control, 2rem)');
  assert.equal(value(layoutRules, tool, 'height'), 'var(--hb-account-control, 2rem)');
  assert.equal(value(grafitRules, ':root', '--hb-account-control'), '2rem');
  assert.equal(value(grafitRules, mentions + '::before', 'width'), 'var(--hb-control-mark)');
  assert.equal(value(grafitRules, mentions + '::before', 'height'), 'var(--hb-control-mark)');
  assert.equal(value(grafitRules, habitat + ':is([data-habitat-tools], [data-haven-region="voice-controls"])', '--hb-mark'), 'var(--hb-control-mark)');
  assert.equal(value(grafitRules, ':root', '--hb-control-mark'), '1.25rem');
  // Centres: the bar and the tool group centre their items, and both groups centre themselves on the bar.
  assert.equal(value(layoutRules, habitat + '[data-haven-region="sidebar-footer"] > [data-haven-region="account"]', 'align-items'), 'center');
  assert.equal(value(layoutRules, habitat + '[data-habitat-tools]', 'align-items'), 'center');
  assert.equal(value(grafitRules, mentions, 'align-self'), 'center');
  assert.equal(value(grafitRules, habitat + '[data-haven-region="account"] [data-habitat-tools]', 'align-self'), 'center');
  // Equal gaps: no gap between the boxes, so the drawings are spaced by their equal padding.
  assert.equal(value(grafitRules, habitat + '[data-haven-region="account"] [data-habitat-tools]', 'gap'), '0');
  assert.equal(value(grafitRules, habitat + '[data-haven-region="sidebar-footer"] > [data-haven-region="account"]:has(> #mentions-btn)', 'gap'), '0');
  assert.equal(value(grafitRules, mentions, 'color'), 'var(--text-secondary)');
  assert.equal(value(layoutRules, tool, 'color'), 'var(--text-secondary)');
  assert.equal(value(layoutRules, habitat + '[data-habitat-tools] > button.muted', 'color'), 'var(--danger)');
});

test('a category heading is as tall at rest as when its row actions appear on hover', () => {
  // The actions enter the flow on hover; a shorter heading grew by 8px and shifted every channel below it.
  const action = grafitRules.find(r => r.selector === '[data-habitat-row-action]' && r.property === 'height')?.value;
  const heading = grafitRules.find(r => r.selector === app + '#channel-list > .category-label, ' + app + '#dm-list .dm-category-header' && r.property === 'min-height')?.value;
  assert.equal(heading, action);
});

test('the default tab icon carries transparency for its rounded corners, and server icons are rounded too', () => {
  // A square tile looked harsh in the tab strip. An RGB file cannot have see-through corners.
  const png = fs.readFileSync(path.join(__dirname, '../public/favicon.png'));
  assert.equal(png[25], 6, 'colour type is RGBA');
  assert.match(fs.readFileSync(path.join(__dirname, '../public/js/modules/app-branding.js'), 'utf8'), /this\._roundFavicon\(link, iconUrl\)/);
});

test('every uppercase label in Grafit uses the one small-caps style', () => {
  // Four trackings and two weights made the sidebar, members and settings read as different authors.
  const root = property => grafitRules.find(r => r.selector === ':root' && r.property === property)?.value;
  assert.equal(root('--hb-caps-font'), '700 var(--hb-text-xs)/1.25 var(--font-main)');
  assert.equal(root('--hb-caps-track'), '.02em');
  assert.equal(root('--hb-caps-ink'), 'var(--text-muted)');
  const plain = value => value.replace(/\s*!important$/, '');
  const caps = [...new Set(grafitRules.filter(r => r.property === 'text-transform' && plain(r.value) === 'uppercase').map(r => r.selector))];
  assert.ok(caps.length >= 12, 'the category, member, settings, switcher, picker and room headings: ' + caps.length);
  // The unread divider's label sits on its red badge and keeps the badge ink.
  const badge = '#messages .new-messages-divider span';
  for (const selector of caps) {
    const own = property => grafitRules.filter(r => r.selector === selector && r.property === property).map(r => plain(r.value));
    assert.deepEqual(own('font'), ['var(--hb-caps-font)'], selector);
    assert.deepEqual(own('letter-spacing'), ['var(--hb-caps-track)'], selector);
    assert.deepEqual(own('font-size').concat(own('font-weight')), [], selector);
    assert.deepEqual(own('color'), [selector === badge ? 'var(--danger-text)' : 'var(--hb-caps-ink)'], selector);
  }
  assert.ok(caps.includes(badge));
  assert.ok(caps.includes('[data-haven-page="app"] #channel-list .sub-tag-label'), 'inline 10.4px tag groups join the style');
  for (const [name, rules] of [['layout', layoutRules], ['Grafit light', lightRules]]) {
    assert.ok(!rules.some(r => r.property === 'text-transform' && plain(r.value) === 'uppercase'), name + ' has no caps of its own');
    assert.ok(!rules.some(r => /^--hb-caps-/.test(r.property)), name + ' inherits the caps tokens');
  }
  // Profile labels stay sentence case at 600.
  const label = grafitRules.filter(r => r.selector === '[data-haven-page="app"] .profile-popup-section-label');
  assert.ok(label.some(r => r.property === 'text-transform' && r.value === 'none'));
  assert.ok(label.some(r => r.property === 'font-weight' && r.value === '600'));
});

test('off-scale sizes are gone and the display face starts at the xl step', () => {
  for (const [name, rules] of sources) {
    // The 17px phone title and the 15px fixed face initial sat between steps.
    for (const { selector, property, value } of rules) {
      if (/^(?:font|font-size|--hb-phone-title-size)$/.test(property)) {
        assert.doesNotMatch(value, /1\.0625rem|\.9375rem/, name + ' ' + selector);
      }
      assert.notEqual(property, '--hb-phone-title-size', name + ' ' + selector);
    }
  }
  const phone = grafitRules.find(r => r.selector === 'html[data-habitat-layout="compact"] .channel-info:has([data-habitat-channel-title]) h3, html[data-habitat-layout="compact"] #channel-header-name[data-habitat-voice-title]::after' && r.property === 'font-size');
  assert.equal(phone?.value, 'var(--hb-text-lg)');
  const face = layoutRules.filter(r => r.selector === '[data-habitat-face]');
  assert.ok(face.some(r => r.property === 'container-type' && r.value === 'inline-size'));
  assert.ok(face.some(r => r.property === 'font' && r.value === '700 var(--hb-text-md)/1 var(--font-main)'));
  assert.ok(layoutRules.some(r => r.selector === '[data-habitat-face] > [data-habitat-face-art]' && r.property === 'font-size' && r.value === '45cqi'));
  // Bricolage only at --hb-text-xl and above: a smaller title uses the interface face.
  const display = new Set(['var(--hb-text-xl)', 'var(--hb-text-2xl)', 'var(--hb-text-display)', '1.5rem', '2rem']);
  for (const { selector, property, value } of grafitRules) {
    if (property === 'font' && value.includes('var(--font-heading)')) {
      assert.ok(display.has(components(value)[1]), selector + ' { font: ' + value + ' }');
    }
    if (property === 'font-family' && value === 'var(--font-heading)') {
      const size = grafitRules.find(r => r.selector === selector && r.property === 'font-size')?.value;
      assert.ok(display.has(size), selector + ' sets the display face at ' + size);
    }
  }
  assert.ok(grafitRules.some(r => r.selector === '.modal-overlay :is(h2, h3, h4, h5, h6)' && r.property === 'font-family' && r.value === 'var(--font-main)'),
    "Haven's 18px dialog headings leave the display face");
  assert.ok(layoutRules.some(r => r.selector === '[data-habitat-dialog-top] > h2' && r.property === 'font' && r.value === '700 var(--hb-text-lg)/1.35 var(--font-main)'));
});

test('weights follow their roles in the quick switcher, account bar and header title', () => {
  const value = (selector, property) => grafitRules.find(r => r.selector === selector && r.property === property)?.value;
  // The switcher field shouted louder than the page title at 600 24px.
  assert.equal(value('[data-haven-page="app"] #quick-switcher-input', 'font'), '500 var(--hb-text-lg)/1.25 var(--font-main)');
  assert.equal(value('html[data-habitat-layout] #current-user', 'font-weight'), '500');
  assert.equal(value('[data-haven-page="app"] .channel-info h3', 'font'), '600 var(--hb-text-md)/1.25 var(--font-main)');
  assert.match(theme, /Weight roles\. 400: body[^*]*500: rows,[^*]*600: emphasis[^*]*700: dialog/);
});
