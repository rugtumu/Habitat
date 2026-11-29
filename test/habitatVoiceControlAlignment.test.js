'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const theme = read('themes/habitat-grafit.theme.css');
const rules = Array.from(theme.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g),
  ([, selector, body]) => ({ selector: selector.trim(), body }));

function declarations(ending) {
  const bodies = rules.filter(rule => rule.selector.endsWith(ending)).map(rule => rule.body);
  assert.ok(bodies.length, ending);
  return bodies.join('\n');
}

function square(ending, size) {
  const body = declarations(ending);
  for (const axis of ['width', 'height']) assert.ok(body.includes(axis + ': ' + size + ';'), ending + ' ' + axis);
}

test('the connected bar spaces the speaker and title without allocating space to hidden room text', () => {
  square('.voice-bar-icon', 'var(--hb-control-mark-sm)');
  assert.match(declarations('.voice-bar-icon > *'), /display: none/);
  assert.match(declarations('.voice-bar-channel[data-habitat-voice-title]'), /gap: 0;/);
  const speaker = '.voice-bar-channel[data-habitat-room-link="voice"]::before';
  square(speaker, 'var(--hb-control-mark-sm)');
  assert.match(declarations(speaker), /margin-inline-end: \.25rem;/);
  assert.match(declarations('.voice-bar-status'), /grid-template-columns: var\(--hb-control-mark-sm\) minmax\(0, 1fr\);\s*gap: \.125rem \.25rem;/);
  assert.match(declarations('.voice-bar-status-copy'), /display: contents;/);
  assert.match(declarations('.voice-bar-channel'), /grid-column: 2;/);
  assert.match(declarations('.voice-bar-badges'), /padding-inline-start: calc\(var\(--hb-control-mark-sm\) \+ \.25rem\);/);
  square('.voice-bar-leave::before', 'var(--hb-control-mark)');
  assert.match(declarations('.voice-bar-leave'), /gap: 0;/);
});

test('every real and mirrored dock action has one centered drawing before and after Glyphs loads', () => {
  const row = ':is([data-habitat-tools], [data-haven-region="voice-controls"], [data-habitat-stage-controls]) > button';
  assert.match(declarations(row), /gap: 0; font-size: 0;/);
  square(row + '::before', 'var(--hb-mark)');
  assert.match(declarations(row + '::before'), /mask: var\(--hb-call-icon\) center \/ contain no-repeat/);
  const hidden = rules.find(rule => rule.selector.includes(row + ' > :is(.haven-glyph, svg)'));
  assert.ok(hidden && hidden.selector.includes('.voice-header-btn.muted::after') && hidden.body.includes('display: none'));
  assert.match(declarations(':is([data-habitat-tools], [data-haven-region="voice-controls"])'), /--hb-mark: var\(--hb-control-mark\)/);
  const page = read('public/app.html');
  const panel = page.match(/<div id="voice-panel"[^>]*>([\s\S]*?)<\/div>/)[1];
  const ids = Array.from(panel.matchAll(/<button id="([^"]+)"/g), match => match[1]);
  const mapped = rules.filter(rule => rule.body.includes('--hb-call-icon:'));
  assert.ok(ids.includes('voice-cam-btn') && ids.includes('voice-leave-sidebar-btn'));
  for (const id of [...ids, 'voice-mute-btn', 'voice-mute-btn-header', 'voice-deafen-btn', 'voice-deafen-btn-header', 'open-settings-btn']) {
    assert.ok(mapped.some(rule => new RegExp('#' + id + '(?=[,):]|$)').test(rule.selector)), id);
  }
  for (const [id, off, on] of [['voice-mute-btn', 'mic', 'mic-off'], ['voice-deafen-btn', 'headphones', 'headphones-off']]) {
    for (const [suffix, icon] of [['', off], ['[aria-pressed="true"]', on]]) {
      assert.ok(mapped.some(rule => rule.selector.includes('[data-habitat-for="' + id + '"]' + suffix + ')')
        && rule.body.includes('var(--hb-icon-' + icon + ')')), id + ' ' + icon);
    }
  }
  assert.match(declarations('[data-habitat-call-more]'), /--hb-icon-more/);
  assert.match(declarations(':is(#voice-leave-sidebar-btn, [data-habitat-for="voice-bar-leave-btn"])'), /--hb-icon-hangup/);
});

test('name and mute plates share a 24px centerline and Watch centers its dense play drawing', () => {
  const stage = '[data-habitat-call-stage] ';
  assert.match(declarations(':is(.webcam-tile-label, .screen-share-tile-label)'), /padding: \.125rem \.5rem;[\s\S]*var\(--hb-text-sm\)\/1\.25rem/);
  assert.match(declarations(stage + '.voice-user-item .voice-status-icons'), /box-sizing: border-box; min-height: 1\.5rem;/);
  const offer = stage + '.voice-user-item[data-habitat-offer] .voice-stream-badge.live';
  assert.match(declarations(offer), /justify-content: center; gap: 0;/);
  square('.voice-user-item:not([data-habitat-focused]) [data-habitat-watch-label]::after', 'min(var(--hb-control-mark), 100%)');
});

test('the stage header and participant More match their neighboring 20px controls', () => {
  square(':is([data-habitat-stage-title], [data-habitat-stage-fullscreen]) > [data-habitat-mark]', 'var(--hb-control-mark)');
  square('.voice-user-menu-btn::before', 'var(--hb-control-mark)');
  assert.match(declarations('.voice-user-menu-btn::before'), /mask: var\(--hb-icon-more\)/);
  assert.match(declarations('.voice-user-menu-btn > :is(.haven-glyph, svg)'), /display: none;/);
  assert.match(declarations('[data-habitat-call-stage] .voice-user-menu-btn'), /font-size: 0; gap: 0; letter-spacing: 0;/);
});

test('account and DM identities center their artwork and the phone call bar shares one mark size', () => {
  const account = 'html[data-habitat-layout] [data-habitat-account-portrait]';
  square(account, '2rem');
  assert.match(declarations(account), /display: grid; place-items: center;/);
  square('[data-habitat-header-avatar] > :is([data-habitat-face], #dm-pip-avatar-wrap)', '2rem');
  square('[data-habitat-header-group] > [data-habitat-mark]', 'var(--hb-control-mark)');
  square('[data-habitat-phone-call] span[data-habitat-mark]', 'var(--hb-control-mark)');
});
