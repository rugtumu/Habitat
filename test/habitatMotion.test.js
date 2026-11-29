'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const HabitatLayout = require('../plugins/HabitatLayout.plugin.js');

const ROOT = path.join(__dirname, '..');
const theme = fs.readFileSync(path.join(ROOT, 'themes/habitat-grafit.theme.css'), 'utf8');
const accessibility = fs.readFileSync(path.join(ROOT, 'public/css/style-accessibility.css'), 'utf8');

function keyframes(css) {
  return [...css.matchAll(/@keyframes\s+([\w-]+)\s*\{((?:[^{}]*\{[^{}]*\})*)\s*\}/g)]
    .map(([, name, body]) => ({ name, properties: [...body.matchAll(/([\w-]+)\s*:/g)].map((hit) => hit[1]) }));
}

// Cheap to draw, and they add to an element's own transform instead of replacing it.
const CHEAP = new Set(['opacity', 'translate', 'scale', 'rotate']);

test('Habitat animations only move what is cheap to draw', () => {
  for (const [where, css] of [['theme', theme], ['layout plugin', HabitatLayout.CSS]]) {
    const frames = keyframes(css);
    assert.ok(frames.length > 0, `${where} defines its animations`);
    for (const { name, properties } of frames) {
      for (const property of properties) {
        assert.ok(CHEAP.has(property), `${where}: @keyframes ${name} animates ${property}`);
      }
    }
  }
});

test('an animation never replaces the transform Haven positions an element with', () => {
  // Rules that only exist to move things: keyframes, :active presses, the menu chevron.
  const moving = [
    ...(theme.match(/@keyframes[\s\S]*?\n\}\n/g) || []),
    ...(HabitatLayout.CSS.match(/@keyframes[\s\S]*?\n\}\n/g) || []),
    ...(theme.match(/[^{}]*:active\s*\{[^}]*\}/g) || []),
    ...(HabitatLayout.CSS.match(/[^{}]*:active\s*\{[^}]*\}/g) || []),
    ...(HabitatLayout.CSS.match(/[^{}]*aria-expanded="true"[^{}]*\{[^}]*\}/g) || [])
  ];
  assert.ok(moving.length >= 6);
  for (const rule of moving) assert.doesNotMatch(rule, /(^|[\s;{])transform\s*:/, rule.trim().slice(0, 80));
});

test('windows, pickers, menus and the voice bar arrive instead of blinking in', () => {
  const animated = (selector) => new RegExp(
    selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '[^{}]*\\{[^}]*animation:\\s*hb-(fade|rise|drop|pop)'
  );
  for (const selector of ['.modal-overlay > .modal', '.reply-bar', '.mobile-server-menu', '.haven-tooltip']) {
    assert.match(theme, animated(selector), `${selector} has no entrance`);
  }
  for (const selector of ['#emoji-picker', '.user-context-menu', '.msg-toolbar', '.voice-bar']) {
    assert.ok(new RegExp(selector.replace('.', '\\.') + '[\\s\\S]{0,900}?animation:\\s*hb-').test(theme), `${selector} has no entrance`);
  }
  assert.match(HabitatLayout.CSS, /\[data-habitat-menu\]:not\(\[hidden\]\)\s*\{[^}]*animation:\s*habitat-layout-drop/);
  assert.match(HabitatLayout.CSS, /\[data-habitat-dialog-panel\]\s*\{[^}]*animation:\s*habitat-layout-pop/);
});

test('entrances are short: nothing makes a member wait for the interface', () => {
  const tokens = { '--hb-fast': 0.12, '--hb-base': 0.18 };
  for (const [name, seconds] of Object.entries(tokens)) {
    assert.match(theme, new RegExp(`${name}:\\s*${String(seconds).replace('0.', '\\.')}s`), `${name} changed`);
  }
  const durations = [];
  for (const css of [theme, HabitatLayout.CSS]) {
    const root = css.match(/(?:^|\n)(?::root|:where\(:root\))\s*\{([^}]*)\}/)[1];
    const secondsByToken = new Map([...root.matchAll(/(--hb-(?:fast|base)):\s*([\d.]+)s;/g)]
      .map(([, name, value]) => [`var(${name})`, Number(value)]));
    for (const [, duration] of css.matchAll(/(?:\banimation:|,)\s*(?:hb-|habitat-layout-)[\w-]+\s+([^\s;}]+)/g)) {
      const literal = duration.match(/^(\d*\.?\d+)(ms|s)$/);
      const seconds = literal
        ? Number(literal[1]) / (literal[2] === 'ms' ? 1000 : 1)
        : secondsByToken.get(duration);
      assert.ok(Number.isFinite(seconds), `unresolved animation duration ${duration}`);
      durations.push(seconds);
    }
  }
  assert.ok(durations.length >= 4);
  for (const seconds of durations) assert.ok(seconds <= 0.25, `an entrance takes ${seconds}s`);
  assert.doesNotMatch(theme + HabitatLayout.CSS, /animation:[^;]*infinite/, 'nothing moves on its own');
});

test('reduced motion is left to Haven\'s own switch in the app, and follows the system on the login page', () => {
  // The switch this relies on: it must still zero every animation and transition.
  assert.match(accessibility, /html\.reduce-motion \*[\s\S]{0,200}animation-duration:\s*0\.001ms !important/);
  assert.match(accessibility, /transition-duration:\s*0\.001ms !important/);
  const media = theme.match(/@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\n\}\n/g) || [];
  assert.equal(media.length, 1);
  assert.match(media[0], /\[data-haven-page="auth"\]/);
  assert.doesNotMatch(media[0], /data-haven-page="app"|html\[data-haven-theme-api/,
    'forcing it in the app would override a member who set the switch to off');
  assert.doesNotMatch(HabitatLayout.CSS, /prefers-reduced-motion/);
});

test('the rail pill fades in and paints round ends at 8, 20 and 40px', () => {
  const rules = [...theme.matchAll(/\[data-haven-region="server-rail"\] \.server-icon(:[^{}]*?)?::before\s*\{([^}]+)\}/g)];
  assert.equal(rules.length, 4);
  for (const [, selector] of rules) assert.ok(selector.startsWith(':where(.home, .remote, [data-habitat-inbox])'),
    'only navigable server and Messages bubbles get a rail pill');
  const [, , base] = rules[0];
  assert.match(base, /width: \.25rem;/);
  assert.match(base, /height: \.5rem;/);
  assert.match(base, /border-radius: var\(--hb-radius-pill\)/);
  assert.match(base, /opacity: 0;/);
  assert.match(base, /transition: opacity var\(--hb-fast\)/);
  for (const [, , body] of rules) assert.doesNotMatch(body, /(?:scale|border):/);
  assert.match(rules[1][1], /server-has-unread.*\.server-unread-dot\.active.*data-habitat-count/);
  assert.match(rules[2][1], /:hover, :focus-within/);
  assert.match(rules[3][1], /\[aria-pressed="true"\].*\.active:not\(\[aria-pressed="false"\]\)/);
  for (const [, , body] of rules.slice(1)) assert.match(body, /opacity: 1;/);
  const height = body => Number(body.match(/height: ([\d.]+)rem;/)?.[1] || .5) * 16;
  assert.deepEqual(rules.slice(1).map(([, , body]) => height(body)), [8, 20, 40]);
  // Both the real tile and the image face must use the resting circle.
  const tile = theme.match(/\[data-haven-page="app"\] \[data-haven-region="server-rail"\] \.server-icon:has\(> \.server-bubble-face\) \{([^}]+)\}/)[1];
  assert.match(tile, /border-radius: 50%; transition: opacity var\(--hb-fast\)/);
  assert.match(theme, /\.server-icon:is\(:hover, :focus-within, \[aria-pressed="true"\], \.active:not\(\[aria-pressed="false"\]\)\):has\(> \.server-bubble-face\) \{\s*border-radius: var\(--hb-radius-lg\)/);
  assert.match(theme, /\.server-icon > \.server-bubble-face \{\s*inset: 0; border-radius: inherit;/);
  assert.match(theme, /\.server-icon:is\(:hover, :focus-within, \[aria-pressed="true"\][^{}]*> \.server-bubble-face \{\s*opacity: 0/);
  assert.match(theme, /@media \(min-width: 769px\) \{\s*html\[data-habitat-layout\] \[data-haven-region="server-rail"\] \{[^}]*width: 4\.5rem;[^}]*gap: \.5rem;[^}]*\}\s*[^{}]*\.server-icon \{\s*width: 3rem; height: 3rem;/);
  assert.match(theme, /\[data-haven-region="server-list"\] \{[^}]*gap: \.5rem;/);
  assert.match(theme, /\[data-habitat-count\]:not\(:empty\) \{ outline: \.125rem solid var\(--hb-rail\)/);
});

test('draggable channels keep their pointer until Haven starts the drag and row highlights fade behind the text', () => {
  assert.match(theme, /#channel-list :is\(\.channel-item, \.sub-channel-item\)\[draggable="true"\]:not\(\.ch-dragging\) \{\s*cursor: pointer;/);
  assert.match(theme, /#online-users \.user-item\)::after \{[^}]*pointer-events: none;[^}]*opacity: 0;\s*transition: opacity var\(--hb-fast\)/);
  assert.match(theme, /#online-users \.user-item\):hover::after \{\s*opacity: 1;/);
});

test('the closed channel dialog and stale desktop Members panel are suppressed at their owning surfaces', () => {
  assert.match(theme, /\[data-habitat-channel-tools\]:not\(\[open\]\) > #habitat-channel-actions-sheet \{ display: none; \}/);
  assert.match(theme, /@media \(max-width: 900px\) \{[^{}]*html\[data-habitat-layout="desktop"\] #app-body:not\(\.mobile-right-open\) #right-sidebar\[data-habitat-fixed-members="desktop"\] \{[^}]*visibility: hidden;/);
  assert.match(theme, /#app-body.mobile-right-open #right-sidebar\[data-habitat-fixed-members\] \{\s*translate: none;/);
});

test('the full Turkish server menu can extend over chat and Invite paints its accessible name', () => {
  assert.match(theme, /\[data-haven-region="navigation-sidebar"\]:has\(#habitat-menu-server:not\(\[hidden\], \[data-habitat-sheet\]\)\) \{\s*overflow: visible;/);
  // One width rule: no later same-specificity rule caps the server menu to 14rem.
  assert.doesNotMatch(theme, /min\(18rem, calc\(100vw - 1rem\)\)/);
  assert.doesNotMatch(theme, /#habitat-menu-server:not\(\[data-habitat-sheet\]\) \{ max-width: calc\(100% - 1rem\); \}/);
  assert.match(theme, /:root \{ --hb-action-menu-width: 15\.5rem; \}/);
  const last = [...theme.matchAll(/#habitat-menu-server:not\(\[data-habitat-sheet\]\) \{\s*width: ([^;]+);/g)].at(-1);
  assert.equal(last[1], 'min(max(var(--hb-action-menu-width), 100% - 1rem), calc(100vw - 1rem))');
  assert.ok(last.index > theme.indexOf('#message-context-menu):not([data-habitat-sheet]),'), 'the server width follows the shared menu rule');
  assert.match(theme, /#habitat-menu-server #right-btn-invite-popout::after \{ content: attr\(aria-label\);/);
});
