'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

test('cached and native Date formatters agree across preferences and option defaults', async () => {
  const app = Object.create((await import('../public/js/modules/app-utilities.js')).default);
  const day = new Date('2026-11-01T05:30:00Z');
  const cases = {
    _fmtTime: ['toLocaleTimeString', [{}, { hour: '2-digit', minute: '2-digit' },
      { hour: 'numeric', minute: 'numeric', second: '2-digit', hour12: true },
      { year: 'numeric' }, { hour: 'numeric', timeZone: 'UTC', hourCycle: 'h23' }, { timeStyle: 'short' }]],
    _fmtDate: ['toLocaleDateString', [{}, { year: 'numeric', month: '2-digit', day: '2-digit' },
      { weekday: 'long' }, { hour: '2-digit' }, { dateStyle: 'full' }]],
    _fmtDateTime: ['toLocaleString', [{}, { day: 'numeric', hour: '2-digit' }, { second: 'numeric' },
      { timeStyle: 'short', dateStyle: 'full' }]],
  };
  for (const timezone of [undefined, 'Europe/Istanbul', 'America/New_York', 'Unknown/Zone']) {
    for (const time_format of [undefined, '12', '24']) {
      app._userPrefs = { timezone, time_format };
      for (const locale of [undefined, 'tr', 'en-US', 'en-GB', 'de']) {
        for (const [method, [native, options]] of Object.entries(cases)) {
          for (const opt of options) {
            for (const date of [day, new Date('2026-11-01T06:30:00Z'), new Date(NaN)]) {
              assert.equal(app[method](date, opt, locale), date[native](locale, app._dtOpts(opt)));
            }
          }
        }
      }
    }
  }
  assert.throws(() => app._fmtDate(day, { timeStyle: 'short' }), TypeError);
  assert.throws(() => app._fmtTime(day, { dateStyle: 'short' }), TypeError);
});

test('today and yesterday match the old renderer across midnight and a same-minute zone change', async t => {
  const app = Object.create((await import('../public/js/modules/app-utilities.js')).default);
  app._startDayRolloverWatch = () => {};
  t.after(() => { delete global.t; });
  global.t = (key, { time }) => key + ' ' + time;
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-03-08T07:59:59Z') });
  const dayOpts = { year: 'numeric', month: '2-digit', day: '2-digit' };
  function reference(date) {
    const now = new Date();
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    const dayKey = d => d.toLocaleDateString(undefined, app._dtOpts(dayOpts));
    const time = date.toLocaleTimeString(undefined, app._dtOpts({ hour: '2-digit', minute: '2-digit' }));
    if (dayKey(date) === dayKey(now)) return global.t('utils.today_at', { time });
    if (dayKey(date) === dayKey(yesterday)) return global.t('utils.yesterday_at', { time });
    return date.toLocaleDateString(undefined, app._dtOpts({})) + ' ' + time;
  }
  for (const jump of [0, 2000, 86400000]) {
    t.mock.timers.tick(jump);
    for (const timezone of [undefined, 'America/Los_Angeles', 'Europe/Istanbul']) {
      for (const time_format of ['12', '24']) {
        app._userPrefs = { timezone, time_format };
        for (const iso of ['2026-03-08T07:59:59Z', '2026-03-08T08:00:01Z', '2026-03-07T14:00:00Z', '2025-01-01Z']) {
          assert.equal(app._formatTime(iso), reference(new Date(iso)));
        }
      }
    }
  }
});
