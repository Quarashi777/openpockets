import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { loadAppsScript } from './helpers/apps-script-env.ts';
import type { AppServer } from './helpers/apps-script-env.ts';
import fs from 'node:fs';
const file = path.resolve(import.meta.dirname, '..', 'dist', 'DateService.js');

// These tests call getPeriod_ without a week start.
function subject() { return loadAppsScript(fs.existsSync(file) ? [file] : []) as Omit<AppServer, 'getPeriod_'> & { getPeriod_(range: string, anchorDate: string, weekStart?: string): Period }; }

test('month-day period includes leap day and emits every day', () => {
  const context = subject();
  assert.equal(typeof context.getPeriod_, 'function');
  const period: Period = JSON.parse(JSON.stringify(context.getPeriod_('day', '2028-02-29')));
  assert.equal(period.from, '2028-02-01');
  assert.equal(period.to, '2028-02-29');
  assert.equal(period.buckets.length, 29);
});

test('week period emits every complete Monday-to-Sunday week overlapping August 2026', () => {
  const period: Period = JSON.parse(JSON.stringify(subject().getPeriod_('week', '2026-08-30')));
  assert.equal(period.from, '2026-07-27');
  assert.equal(period.to, '2026-09-06');
  assert.deepEqual(period.buckets.map((bucket) => [bucket.key, bucket.to, bucket.label]), [
    ['2026-07-27', '2026-08-02', '7/27–8/2'],
    ['2026-08-03', '2026-08-09', '8/3–8/9'],
    ['2026-08-10', '2026-08-16', '8/10–8/16'],
    ['2026-08-17', '2026-08-23', '8/17–8/23'],
    ['2026-08-24', '2026-08-30', '8/24–8/30'],
    ['2026-08-31', '2026-09-06', '8/31–9/6']
  ]);
});

test('week period contains each displayed date exactly once in consecutive seven-day buckets', () => {
  const context = subject();
  const period = context.getPeriod_('week', '2026-08-01');
  const dates = period.buckets.flatMap((bucket) => {
    const values = [];
    for (let date = context.parseDateString_(bucket.key); context.dateString_(date) <= bucket.to!; date.setUTCDate(date.getUTCDate() + 1)) values.push(context.dateString_(date));
    return values;
  });
  assert.equal(dates.length, 42);
  assert.equal(new Set(dates).size, 42);
  assert.equal(dates[0], '2026-07-27');
  assert.equal(dates[41], '2026-09-06');
});

test('week period safely includes complete weeks across leap February and a year boundary', () => {
  const leap = JSON.parse(JSON.stringify(subject().getPeriod_('week', '2028-02-29')));
  assert.equal(leap.from, '2028-01-31');
  assert.equal(leap.to, '2028-03-05');
  const january = JSON.parse(JSON.stringify(subject().getPeriod_('week', '2026-01-01')));
  assert.equal(january.from, '2025-12-29');
  assert.equal(january.to, '2026-02-01');
});

test('year-month period emits all twelve months', () => {
  const period: Period = JSON.parse(JSON.stringify(subject().getPeriod_('month', '2026-09-10')));
  assert.equal(period.from, '2026-01-01');
  assert.equal(period.to, '2026-12-31');
  assert.deepEqual(period.buckets.map((item) => item.key), ['2026-01','2026-02','2026-03','2026-04','2026-05','2026-06','2026-07','2026-08','2026-09','2026-10','2026-11','2026-12']);
});
