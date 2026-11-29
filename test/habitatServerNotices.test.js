'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { makeDocument } = require('./fakeDom');

function client(locale = 'tr') {
  const doc = makeDocument();
  const catalog = JSON.parse(fs.readFileSync(path.join(__dirname, '../public/locales', locale + '.json')));
  const t = (key, params = {}) => key.split('.').reduce((obj, part) => obj[part], catalog)
    .replace(/\{\{(\w+)\}\}/g, (_, name) => params[name]);
  const app = { socket: new EventEmitter(), currentChannel: 'chat' };
  for (const file of ['server-notices', 'socket-channels', 'socket', 'drafts', 'threads', 'pip-panels']) {
    const source = fs.readFileSync(path.join(__dirname, '../public/js/modules/app-' + file + '.js'), 'utf8').replace(/^import .*;$/mg, '');
    Object.assign(app, vm.runInNewContext(source.replace('export default {', '({').replace(/};\s*$/, '})'),
      { t, document: doc, Event, setTimeout() {}, clearTimeout() {} }));
  }
  const feed = doc.createElement('ul');
  doc.body.appendChild(feed);
  function composer(id, type, parent = doc.body) {
    const area = doc.createElement('div');
    area.className = type;
    parent.appendChild(area);
    const input = doc.createElement('textarea');
    input.id = id;
    area.appendChild(input);
    input.closest = selector => {
      for (let p = input; p; p = p.parentNode) {
        if (selector.split(', ').includes('.' + p.className)) return p;
      }
      return null;
    };
    input.dispatchEvent = event => input.dispatch(event.type);
    return input;
  }
  const toasts = [];
  Object.assign(app, {
    _showToast: (...args) => toasts.push(args), _revertPendingChannelToggle() {},
    _draftStore: () => ({}), _resizeComposerDraft() {},
  });
  app._listenPresenceAndVoice();
  return { app, doc, feed, composer, toasts };
}

test('wire receipts use the selected catalog and keep the original category for the dialog', () => {
  const { app, toasts } = client();
  const raw = 'Category set to "Oyun \"<b>$&\""';
  const toast = (message, type = 'success') => app.socket.emit('toast', { message, type });
  app._habitatAddToast = data => data.message === raw;
  toast(raw);
  assert.deepEqual(toasts, []);
  delete app._habitatAddToast;
  toast(raw);
  toast('Defaults for new members saved');
  toast('🎙️ Voice bitrate set to 96 kbps');
  toast('Screen sharing enabled for this channel');
  toast('Fetching playlist…', 'info');
  toast('Custom room text', 'warning');
  toast('constructor');
  assert.deepEqual(toasts, [
    ['Kategori “Oyun "<b>$&"” olarak ayarlandı', 'success'],
    ['Yeni üyeler için varsayılan ayarlar kaydedildi', 'success'],
    ['Ses bit hızı 96 kb/sn olarak ayarlandı', 'success'],
    ['Yayınlar bu kanalda açıldı', 'success'],
    ['Çalma listesi alınıyor…', 'info'], ['Custom room text', 'warning'], ['constructor', 'success'],
  ]);
  assert.equal(client('en').app._serverToastText(raw), raw);
});

test('a refusal restores the draft and shows one private alert above the matching composer', () => {
  const { app, doc, composer, feed, toasts } = client();
  const box = composer('message-input', 'message-input-area');
  const reason = "New accounts can't post links yet. Try again in about 2 hours.";
  const refuse = () => {
    app._lastSendDraft = { code: 'chat', text: 'https://example.com', at: Date.now() };
    app.socket.emit('automod-refused', { surface: 'message' });
    app.socket.emit('error-msg', reason);
  };
  refuse();
  assert.equal(box.value, 'https://example.com');
  const alert = doc.getElementById('message-input-refused');
  assert.equal(alert.getAttribute('role'), 'alert');
  assert.equal(alert.textContent, 'Mesajın gönderilemedi: Yeni hesaplar henüz bağlantı paylaşamıyor. Yaklaşık 2 saat sonra tekrar dene.');
  assert.deepEqual(doc.body.children, [feed, alert, box.parentNode]);
  assert.equal(feed.children.length, 0);
  assert.deepEqual(toasts, []);
  refuse();
  assert.equal(doc.getElementById('message-input-refused'), alert);
  box.dispatch('input');
  assert.equal(alert.hidden, true);
  refuse();
  app._draftSent();
  assert.equal(alert.hidden, true, 'resending the same text clears the old refusal');
  refuse();
  app._draftRestore('elsewhere');
  assert.equal(alert.hidden, true, 'leaving hides the old refusal');
  app.currentChannel = 'elsewhere';
  refuse();
  assert.equal(alert.hidden, true);
  assert.deepEqual(toasts, [[alert.textContent, 'error']]);
  app.socket.emit('error-msg', 'Unrelated error');
  assert.deepEqual(toasts.at(-1), ['Unrelated error', 'error']);
});

test('the preview backend can return the link wait without a surface; tagged profile errors keep their own path', () => {
  const { app, doc, composer, toasts } = client('en');
  composer('message-input', 'message-input-area');
  const reason = "New accounts can't post links yet. Try again in about 1 hour.";
  app._lastSendDraft = { code: 'chat', text: 'https://example.com', at: Date.now() };
  app.socket.emit('error-msg', reason);
  const alert = doc.getElementById('message-input-refused');
  assert.equal(alert.textContent, "Your message couldn't be sent: " + reason);
  assert.equal(app._lastSendDraft, null);
  app.socket.emit('automod-refused', { surface: 'profile' });
  app.socket.emit('error-msg', reason);
  assert.deepEqual(toasts, [[reason, 'error']]);
});

test('known link-policy verdicts translate the reason and preserve the hostname', () => {
  const { app, doc, composer } = client();
  composer('message-input', 'message-input-area');
  const draft = { code: 'chat', at: Date.now() };
  for (const [wire, expected] of [
    ['That link looks deliberately disguised, so it was blocked.', /gerçek adresi kasıtlı olarak gizlenmiş/],
    ['That link is labelled as one site but points to oturum.test, so it was blocked.', /oturum\.test adresine yönlendiriyor/],
    ["Links to foo.test aren't allowed here (domain is not on the allowlist).", /foo\.test.*alan adı izin listesinde yok/],
    ['Custom moderation reason', /: Custom moderation reason$/],
  ]) {
    app._showRefusedSend(draft, wire);
    assert.match(doc.getElementById('message-input-refused').textContent, expected);
  }
});

test('thread, pop-out and forum refusals stay in their corresponding composer', () => {
  const { app, doc, composer, toasts } = client();
  app._activeThreadParent = 18;
  app._activeDMPip = 'direct';
  const thread = composer('thread-input', 'thread-input-area');
  const dm = composer('dm-pip-input', 'dm-pip-input-area');
  const modal = doc.createElement('div');
  modal.className = 'forum-post-modal';
  doc.body.appendChild(modal);
  const forum = composer('forum-post-body', 'forum-field', modal);
  Object.assign(app, { channels: [], _autoEmoteWords: value => value, _takePendingQuote() {}, _applyDMPiPGeometry() {}, _bindDMPiPDrag() {} });
  for (const [input, code, surface] of [[thread, 18, 'message'], [dm, 'direct', 'dm'], [forum, 'chat', 'message']]) {
    if (input === forum) app._forumPostDraft = { code, at: Date.now(), title: 'My post' };
    else app._lastSendDraft = { code, at: Date.now(), inputId: input.id, text: 'example' };
    app.socket.emit('automod-refused', { surface });
    app.socket.emit('error-msg', 'That message has a word this server does not allow (<group>).');
    const alert = doc.getElementById(input.id + '-refused');
    assert.match(alert.textContent, /izin verilmeyen bir sözcük var \(<group>\)/);
    assert.equal(alert.children.length, 0);
    assert.equal(alert.parentNode, input.parentNode.parentNode);
    if (input === thread) {
      app._sendThreadMessage();
      assert.equal(alert.hidden, true);
      app._showRefusedSend(app._lastSendDraft, 'Another refusal');
      app._switchThreadDraft(19);
      assert.equal(alert.hidden, true);
    } else if (input === dm) {
      app._sendDMPiPMessage();
      assert.equal(alert.hidden, true);
      app._showRefusedSend(app._lastSendDraft, 'Another refusal');
      app._openDMPiPBody({}, 'next', dm.parentNode);
      assert.equal(alert.hidden, true);
    } else {
      modal.remove(); // Closing/submitting removes this dialog, including its notice.
      composer('forum-post-body', 'forum-field');
      assert.equal(doc.getElementById('forum-post-body-refused'), null);
    }
  }
  assert.deepEqual(toasts, []);
});
