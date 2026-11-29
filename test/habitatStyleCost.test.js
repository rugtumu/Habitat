'use strict';

// Selector and custom-property shapes that cost style work on every frame.
// A browser re-checks a :has() anchored at the root against the whole page
// whenever anything its argument names changes anywhere (an inline style, a
// hidden toggle, a hover), so those states are mirrored as root attributes.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const HabitatLayout = require('../plugins/HabitatLayout.plugin.js');

const sheets = {
  plugin: HabitatLayout.CSS,
  grafit: fs.readFileSync(path.join(__dirname, '../themes/habitat-grafit.theme.css'), 'utf8'),
  light: fs.readFileSync(path.join(__dirname, '../themes/habitat-grafit-light.theme.css'), 'utf8'),
};
const strip = css => css.replace(/\/\*[\s\S]*?\*\//g, '');

test('no :has() is anchored on html, body or :root', () => {
  // The compound directly before :has(), e.g. html[data-habitat-layout]:has( or body:not(.x):has(.
  const rooted = /(?:^|[\s,>+~(])(?:html|body|:root)(?:\[[^\]]*\]|\.[\w-]+|:not\([^()]*\))*:has\(/m;
  for (const [name, css] of Object.entries(sheets)) {
    const hit = strip(css).match(rooted);
    assert.equal(hit, null, `${name}: ${hit?.[0]}`);
  }
});

test('the members sidebar and the call stage keep :has() off their large subtrees', () => {
  const css = strip(HabitatLayout.CSS);
  assert.doesNotMatch(css, /#right-sidebar:has\(/, 'the member list sits inside the right sidebar');
  // The dock is a direct child; a descendant :hover check walked every tile and roster row on each hover change.
  assert.match(css, /:has\(> \[data-habitat-stage-controls\]:hover\)/);
  assert.doesNotMatch(css, /:has\(\[data-habitat-stage-controls\]:hover\)/);
});

test('the drawer drag offset is registered as not inherited', () => {
  const css = strip(HabitatLayout.CSS);
  for (const [name, syntax] of [['--hb-drag', '<length>'], ['--hb-drag-ratio', '<number>']]) {
    const rule = css.match(new RegExp(`@property ${name} \\{([^}]*)\\}`));
    assert.ok(rule, name);
    assert.match(rule[1], /inherits: false/);
    assert.ok(rule[1].includes(`syntax: '${syntax}'`), name);
  }
  // Only the drawers and the scrim read it, each from its own inline style.
  const users = [...css.matchAll(/([^{}]+)\{[^}]*var\(--hb-drag(?:-ratio)?\)/g)].map(match => match[1].trim());
  assert.ok(users.length >= 3);
  for (const selector of users) {
    assert.match(selector, /(server-rail|navigation-sidebar|context-sidebar|#mobile-overlay)"?\]?\)? ?$/, selector);
  }
});
