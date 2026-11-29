// Habitat fork: a one-off owner notice. It counts down to the localisation
// team's offboarding, then says it happened for one day and stops showing.
// Remove this file, public/css/habitat-countdown.css and their three lines in
// public/app.html after 2 December 2026.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else api.mount(document);
})(typeof self !== 'undefined' ? self : this, function () {
  // 1 December 2026 00:00 in Europe/Istanbul (UTC+3 all year).
  const END_AT = Date.UTC(2026, 10, 30, 21, 0, 0);
  const AFTER_MS = 24 * 60 * 60 * 1000;
  const LABEL = 'YÖRESELLEŞTİRME EKİBİNİN OFFBOARD OLMASINA';
  const DONE = 'YÖRESELLEŞTİRME EKİBİ OFFBOARD OLDU';

  function pad(n) { return String(n).padStart(2, '0'); }

  // Whole seconds left, rounded up so the bar never reads 00:00:00 early.
  function formatRemaining(ms) {
    const total = Math.max(0, Math.ceil(ms / 1000));
    const days = Math.floor(total / 86400);
    const clock = pad(Math.floor(total / 3600) % 24) + ':' + pad(Math.floor(total / 60) % 60) + ':' + pad(total % 60);
    return (days > 0 ? days + ' gün ' : '') + clock + ' kaldı';
  }

  function phaseAt(now, end = END_AT) {
    if (now < end) return 'countdown';
    if (now < end + AFTER_MS) return 'done';
    return 'gone';
  }

  function mount(doc, clock = Date) {
    const bar = doc.getElementById('habitat-countdown');
    if (!bar) return;
    const win = doc.defaultView;
    // The owner wants the notice seen: × hides it for this page only, and a reload brings it back.

    const label = bar.querySelector('[data-countdown-label]');
    const time = bar.querySelector('[data-countdown-time]');
    const status = bar.querySelector('[role="status"]');
    const html = doc.documentElement;
    let timer = 0;
    let resize = null;

    function hide() {
      win.clearTimeout(timer);
      resize?.disconnect();
      bar.remove();
      html.removeAttribute('data-habitat-countdown');
      html.style.removeProperty('--hb-countdown-h');
    }

    function render() {
      const now = clock.now();
      const phase = phaseAt(now);
      if (phase === 'gone') { hide(); return; }
      if (phase === 'countdown') {
        time.textContent = formatRemaining(END_AT - now);
        // Wake on the next whole second of the remaining time.
        timer = win.setTimeout(render, ((END_AT - now) % 1000) || 1000);
      } else {
        if (label.textContent !== DONE) {
          label.textContent = DONE;
          time.textContent = '';
          status.setAttribute('aria-label', 'Yöreselleştirme ekibi 1 Aralık 2026 00:00 itibarıyla offboard oldu');
        }
        timer = win.setTimeout(render, Math.min(END_AT + AFTER_MS - now, 2 ** 31 - 1));
      }
    }

    label.textContent = LABEL;
    bar.hidden = false;
    html.setAttribute('data-habitat-countdown', '');
    // Fixed popovers under the header read the bar's height.
    const measure = () => html.style.setProperty('--hb-countdown-h', (bar.offsetHeight / 16) + 'rem');
    if (win.ResizeObserver) { resize = new win.ResizeObserver(measure); resize.observe(bar); }
    measure();
    bar.querySelector('[data-countdown-close]').addEventListener('click', () => {
      hide();
    });
    render();
  }

  return { END_AT, AFTER_MS, LABEL, DONE, formatRemaining, phaseAt, mount };
});
