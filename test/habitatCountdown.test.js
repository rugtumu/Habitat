'use strict';

// The owner's one-off countdown bar: time text, deadline phases and its place in the page.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const countdown = require('../public/js/habitat-countdown.js');
const { END_AT, AFTER_MS, formatRemaining, phaseAt } = countdown;
const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('the deadline is 1 December 2026 00:00 in Istanbul', () => {
  assert.strictEqual(new Date(END_AT).toISOString(), '2026-11-30T21:00:00.000Z');
  assert.strictEqual(AFTER_MS, 86400000);
});

test('remaining time reads days, then a zero-padded clock', () => {
  const s = 1000;
  assert.strictEqual(formatRemaining((26 * 3600 + 14 * 60 + 9) * s), '1 gün 02:14:09 kaldı');
  assert.strictEqual(formatRemaining((2 * 86400 + 5) * s), '2 gün 00:00:05 kaldı');
  assert.strictEqual(formatRemaining(59 * s), '00:00:59 kaldı');
  assert.strictEqual(formatRemaining(23 * 3600 * s + 59 * 60 * s + 59 * s), '23:59:59 kaldı');
  // A part second rounds up, so the bar never shows zero before the deadline.
  assert.strictEqual(formatRemaining(400), '00:00:01 kaldı');
  assert.strictEqual(formatRemaining(-5000), '00:00:00 kaldı');
});

test('the bar counts down, says it happened for a day, then goes', () => {
  assert.strictEqual(phaseAt(END_AT - 1), 'countdown');
  assert.strictEqual(phaseAt(END_AT), 'done');
  assert.strictEqual(phaseAt(END_AT + AFTER_MS - 1), 'done');
  assert.strictEqual(phaseAt(END_AT + AFTER_MS), 'gone');
});

test('the bar leads the app column and stays quiet for screen readers', () => {
  const html = read('public/app.html');
  const shell = html.indexOf('<div id="app" data-haven-region="app-shell">');
  const bar = html.indexOf('<div id="habitat-countdown"');
  const workspace = html.indexOf('<div id="app-body"');
  assert.ok(shell < bar && bar < workspace);
  assert.match(html, /role="status" aria-live="off" aria-label="[^"]+1 Aralık 2026/);
  assert.match(html, /<script src="\/js\/habitat-countdown\.js[^"]*"><\/script>\s*<div id="app-body"/);
  const css = read('public/css/habitat-countdown.css');
  assert.match(css, /tabular-nums/);
  assert.doesNotMatch(css, /animation|!important/);
  assert.doesNotMatch(read('public/js/habitat-countdown.js'), /setInterval/);
});
