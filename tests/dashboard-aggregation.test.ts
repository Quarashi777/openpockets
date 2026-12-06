import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { loadAppsScript } from './helpers/apps-script-env.ts';
import type { AppServer, Loosened } from './helpers/apps-script-env.ts';
import fs from 'node:fs';

function subject() {
  const src = (name: string) => path.resolve(import.meta.dirname, '..', 'dist', name);
  // The tests pass partial rows and call getPeriod_ without a week start.
  return loadAppsScript<Loosened<AppServer>>(['DateService.js', 'GeneralSettings.js', 'DashboardService.js'].map(src).filter(fs.existsSync));
}

test('aggregateDashboard assigns each transaction to its complete week and excludes outside or deleted rows', () => {
  const context = subject();
  assert.equal(typeof context.aggregateDashboard_, 'function');
  const period = context.getPeriod_('week', '2026-08-30');
  const result = JSON.parse(JSON.stringify(context.aggregateDashboard_([
    { id: 'before', date: '2026-07-26', type: 'income', amount: 999, status: 'active' },
    { id: 'first', date: '2026-07-27', type: 'income', amount: 100, status: 'active' },
    { id: 'aug30', date: '2026-08-30', type: 'expense', amount: 3189, status: 'active' },
    { id: 'aug31', date: '2026-08-31', type: 'expense', amount: 1, status: 'active' },
    { id: 'sep06', date: '2026-09-06', type: 'income', amount: 2, status: 'active' },
    { id: 'deleted', date: '2026-08-30', type: 'expense', amount: 999, status: 'deleted' },
    { id: 'pending', date: '2026-08-30', type: 'expense', amount: 999, status: 'active', commitState: 'pending' },
    { id: 'after', date: '2026-09-07', type: 'income', amount: 500, status: 'active' }
  ], period)));
  assert.deepEqual(result.summary, { income: 102, expense: 3190, net: -3088 });
  assert.equal(result.series.length, 6);
  assert.deepEqual(result.series[0], { label: '7/27–8/2', income: 100, expense: 0 });
  assert.deepEqual(result.series[4], { label: '8/24–8/30', income: 0, expense: 3189 });
  assert.deepEqual(result.series[5], { label: '8/31–9/6', income: 2, expense: 1 });
});

test('category amounts use allocated line items without double counting receipt total', () => {
  const context = subject();
  const entries: CategoryAmount[] = JSON.parse(JSON.stringify(context.categoryAmounts_([
    { id: 'receipt', businessId: 'household', type: 'expense', categoryId: 'hh_other', amount: 107, hasLineItems: true },
    { id: 'legacy', businessId: 'household', type: 'expense', categoryId: 'hh_food', amount: 20, hasLineItems: '' }
  ], [
    { transactionId: 'receipt', categoryId: 'hh_food', allocatedAmountSatang: 6000, status: 'active' },
    { transactionId: 'receipt', categoryId: 'hh_household', allocatedAmountSatang: 4700, status: 'active' }
  ])));
  assert.deepEqual(entries.map((item) => [item.categoryId, item.amount]), [['hh_food', 60], ['hh_household', 47], ['hh_food', 20]]);
  assert.equal(entries.reduce((sum, item) => sum + item.amount, 0), 127);
});

test('category amounts index receipt items once instead of filtering them per transaction', () => {
  const context = subject();
  const items = [
    { transactionId: 'a', categoryId: 'hh_food', allocatedAmountSatang: 100, status: 'active' },
    { transactionId: 'b', categoryId: 'hh_food', allocatedAmountSatang: 200, status: 'active' }
  ];
  const transactions = [
    { id: 'a', businessId: 'household', type: 'expense', categoryId: 'hh_other', amount: 1, hasLineItems: true },
    { id: 'b', businessId: 'household', type: 'expense', categoryId: 'hh_other', amount: 2, hasLineItems: true }
  ];
  assert.equal(typeof context.receiptItemsByTransactionId_, 'function');
  assert.deepEqual(JSON.parse(JSON.stringify(context.categoryAmounts_(transactions, items))), [
    { businessId: 'household', type: 'expense', categoryId: 'hh_food', amount: 1 },
    { businessId: 'household', type: 'expense', categoryId: 'hh_food', amount: 2 }
  ]);
});
