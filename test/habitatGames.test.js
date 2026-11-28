'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('the app, theme preview and bundled menus have no Activities or score controls', () => {
  for (const file of ['public/app.html', 'public/theme-preview.html']) {
    const html = read(file);
    assert.doesNotMatch(html, /activities-(btn|modal|grid)|game-iframe|install-flash-btn|section-score-badges|hide-(own-score|other-scores)|(?:href|src)="\/games\//);
    assert.match(html, /id="section-content-privacy">[\s\S]*?id="hide-nsfw-channels"[\s\S]*?id="blur-nsfw-topics"/);
  }
  for (const name of ['FocusLayout', 'BraidLayout', 'HabitatLayout']) {
    assert.doesNotMatch(read('plugins/' + name + '.plugin.js'), /activities-btn|modals\.activities\.title|\/games\//);
  }
});

test('old standalone game links open the app without loading a game or a leaderboard', () => {
  for (const name of ['flappy', 'flash', 'io-games']) {
    const html = read('public/games/' + name + '.html');
    assert.match(html, /<meta http-equiv="refresh" content="0; url=\/app\.html">/);
    assert.doesNotMatch(html, /<(?:script|iframe|canvas|button)\b|leaderboard/i);
  }
});

test('profile and sidebar ignore old launcher presence and keep shared music and external games', () => {
  const users = vm.runInNewContext(read('public/js/modules/app-users.js').replace('export default', 'module.exports ='), {
    module: { exports: {} }, t: key => key,
  });
  const app = { ...users, _escapeHtml: value => value };
  const playing = { type: 'playing', source: 'haven-game', name: 'Shippy Container' };
  const listening = { type: 'listening', source: 'haven', name: 'A song' };
  for (const render of [app._sidebarActivityHtml, app._profileActivityHtml]) {
    assert.equal(render.call(app, { playing }), '');
    const music = render.call(app, { playing, listening });
    assert.match(music, /A song/);
    assert.doesNotMatch(music, /Shippy/);
    assert.match(render.call(app, { playing: { ...playing, source: 'steam', name: 'A Steam game' } }), /A Steam game/);
  }
});

test('the client offers no built-in game command and no longer relays scores or records', () => {
  const app = read('public/js/app.js');
  const commands = [...app.matchAll(/\bcmd:\s*'([^']+)'/g)].map(m => m[1]);
  assert.ok(commands.includes('play'), 'the voice music command remains available');
  assert.equal(commands.some(cmd => /^(?:games?|activities|flappy|shippy|flight|learn-to-fly-3|bubble-tanks-3|tanks|super-smash-flash-2|io-games|leaderboard|high-?scores?)$/.test(cmd)), false);
  for (const file of ['app.js', ...['ui', 'context', 'socket-events', 'messages', 'pip-panels'].map(name => 'modules/app-' + name + '.js')]) {
    const source = read('public/js/' + file);
    assert.doesNotMatch(source, /_openActivitiesModal|_launchGame|\/games\/|install-flash-roms|flash-rom-status|get-high-scores|submit-high-score|new-high-score|['"]high-scores['"]|toasts\.record_set|haven_hide_(?:own_score|other_scores)/, file);
  }
});
