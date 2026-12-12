import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { loadAppsScript } from './helpers/apps-script-env.ts';
import { FakeSpreadsheet, createSpreadsheetApp, createSheetsService } from './helpers/fake-spreadsheet.ts';

// P9-M2 (docs/25-savings-design.md 25.6): cash on hand, savings and total assets, the home balances and the
// three savings rows of สรุป.
const src = (name: string) => path.resolve(import.meta.dirname, '..', 'dist', name);
const FILES = ['Config.js', 'SheetRepo.js', 'ApiResponse.js', 'AuthService.js', 'MasterService.js', 'GeneralSettings.js', 'AiProviders.js',
  'AiProviderAnthropic.js', 'AiProviderGemini.js', 'AiProviderOpenAiCompat.js', 'TransactionService.js', 'DateService.js', 'DashboardService.js',
  'ReceiptCalculation.js', 'ReceiptService.js', 'SavingsService.js'];

function subject(options: { withoutSavingsSheet?: boolean } = {}) {
  const spreadsheet = new FakeSpreadsheet();
  let uuid = 0;
  let clock = 0;
  const state = { email: 'owner@example.com', today: '2026-12-10' };
  const c = loadAppsScript(FILES.map(src), {
    SpreadsheetApp: createSpreadsheetApp(spreadsheet),
    Sheets: createSheetsService(spreadsheet),
    Session: { getActiveUser: () => ({ getEmail: () => state.email }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    Utilities: {
      getUuid: () => `00000000-0000-4000-8000-${String(++uuid).padStart(12, '0')}`,
      formatDate: (_date: Date, _zone: string, pattern: string) => pattern === 'yyyy-MM-dd' ? state.today : `${state.today}T10:00:${String(clock++ % 60).padStart(2, '0')}+07:00`
    },
    console
  });
  c.initializeSheets_();
  c.appendRow_('users', { email: 'member@example.com', displayName: 'Member', role: 'member', active: true });
  c.appendRow_('businesses', { id: 'shop', nameTh: 'ร้านค้า', nameEn: 'Shop', active: true, sortOrder: 2 });
  if (options.withoutSavingsSheet) spreadsheet.sheets = spreadsheet.sheets.filter((sheet) => sheet.name !== 'savings');
  return { c, spreadsheet, state };
}

const ok = <T>(response: ApiResponse<T>): T => { assert.equal(response.ok, true, JSON.stringify(response)); return (response as ApiSuccess<T>).data; };
const failure = (response: ApiResponse<unknown>) => { assert.equal(response.ok, false); return (response as ApiFailure).error.code; };
let requestNo = 0;
const requestId = () => `22222222-2222-4222-8222-${String(++requestNo).padStart(12, '0')}`;
let txNo = 0;
type C = ReturnType<typeof subject>['c'];

function tx(c: C, businessId: string, type: 'income' | 'expense', amount: number, date: string, extra: Record<string, unknown> = {}) {
  c.appendRow_('transactions', { id: `t${++txNo}`, businessId, type, date, amount, categoryId: businessId === 'shop' ? 'shop_x' : 'hh_food',
    status: 'active', commitState: 'committed', paymentMethod: 'cash', createdAt: `${date}T09:00:00+07:00`, ...extra });
}
function goal(c: C, businessId = 'household') {
  return ok(c.createSavingsGoal({ businessId, name: 'เที่ยว', requestId: requestId() })).id;
}
function entry(c: C, goalId: string, kind: 'deposit' | 'withdraw', amountSatang: number, date = '2026-12-10') {
  ok(c.createSavingsEntry({ kind, goalId, amountSatang, date, note: '', requestId: requestId() }));
}
const dashboard = (c: C, businessId = 'household', anchorDate = '2026-12-10') => ok(c.getDashboard({ businessId, range: 'day', anchorDate }));

test('home balances: cash = opening + income - expense - deposit + withdraw, up to today', () => {
  const { c } = subject();
  ok(c.setOpeningCash({ businessId: 'household', amountSatang: 500000 }));
  tx(c, 'household', 'income', 1000, '2026-11-05');
  tx(c, 'household', 'expense', 250.5, '2026-12-02');
  tx(c, 'household', 'expense', 999, '2026-12-20'); // future-dated: not in the balance yet
  const id = goal(c);
  entry(c, id, 'deposit', 30000, '2026-11-20');
  entry(c, id, 'deposit', 20000, '2026-12-03');
  entry(c, id, 'withdraw', 5000, '2026-12-04');
  const data = dashboard(c);
  // 5000 + 1000 - 250.50 - 300 - 200 + 50 = 5299.50 baht
  assert.deepEqual(JSON.parse(JSON.stringify(data.balances)), { cashSatang: 529950, savingsSatang: 45000, totalAssetsSatang: 574950 });
  // This month's deposits less withdrawals only (the November deposit is outside the period).
  assert.equal(data.periodSavingsSatang, 15000);
  // The period's income and expense do not change with savings.
  assert.equal(data.summary.expense, 1249.5);
  // Balances are "up to today": another period shows the same balances.
  assert.deepEqual(dashboard(c, 'household', '2026-10-01').balances, data.balances);
  assert.equal(dashboard(c, 'household', '2026-10-01').periodSavingsSatang, 0);
});

test('ALL adds up every business; one business sees only its own', () => {
  const { c } = subject();
  ok(c.setOpeningCash({ businessId: 'household', amountSatang: 100000 }));
  ok(c.setOpeningCash({ businessId: 'shop', amountSatang: 50000 }));
  tx(c, 'household', 'income', 200, '2026-12-01');
  tx(c, 'shop', 'expense', 30, '2026-12-01');
  entry(c, goal(c, 'household'), 'deposit', 10000);
  entry(c, goal(c, 'shop'), 'deposit', 4000);
  assert.deepEqual(JSON.parse(JSON.stringify(dashboard(c, 'household').balances)), { cashSatang: 110000, savingsSatang: 10000, totalAssetsSatang: 120000 });
  assert.deepEqual(JSON.parse(JSON.stringify(dashboard(c, 'shop').balances)), { cashSatang: 43000, savingsSatang: 4000, totalAssetsSatang: 47000 });
  assert.deepEqual(JSON.parse(JSON.stringify(dashboard(c, 'ALL').balances)), { cashSatang: 153000, savingsSatang: 14000, totalAssetsSatang: 167000 });
  assert.equal(dashboard(c, 'ALL').periodSavingsSatang, 14000);
});

test('deleted, pending and waiting rows are left out', () => {
  const { c } = subject();
  tx(c, 'household', 'income', 100, '2026-12-01');
  tx(c, 'household', 'income', 70, '2026-12-01', { status: 'deleted' });
  tx(c, 'household', 'income', 80, '2026-12-01', { commitState: 'pending' });
  const id = goal(c);
  entry(c, id, 'deposit', 3000);
  c.appendRow_('savings', { id: 'old', businessId: 'household', kind: 'deposit', goalId: id, date: '2026-12-01', amountSatang: 9999, status: 'deleted' });
  assert.deepEqual(JSON.parse(JSON.stringify(dashboard(c).balances)), { cashSatang: 7000, savingsSatang: 3000, totalAssetsSatang: 10000 });
});

test('deleting a goal with money returns it to cash; total assets stay the same', () => {
  const { c, spreadsheet } = subject();
  tx(c, 'household', 'income', 1000, '2026-12-01');
  const id = goal(c);
  entry(c, id, 'deposit', 40000);
  entry(c, id, 'withdraw', 10000);
  const before = dashboard(c).balances;
  assert.deepEqual(JSON.parse(JSON.stringify(before)), { cashSatang: 70000, savingsSatang: 30000, totalAssetsSatang: 100000 });
  const updatedAt = ok(c.getSavings({ businessId: 'household' })).goals[0].updatedAt;
  ok(c.deleteSavingsGoal({ id, expectedUpdatedAt: updatedAt }));
  // The deleted goal's rows stay in the sheet (as after the M1 checks) and add up to zero.
  assert.ok(spreadsheet.getSheetByName('savings')!.values.length > 3);
  assert.deepEqual(JSON.parse(JSON.stringify(dashboard(c).balances)), { cashSatang: 100000, savingsSatang: 0, totalAssetsSatang: 100000 });
  const data = ok(c.getSavings({ businessId: 'household' }));
  assert.equal(data.cashSatang, 100000);
  assert.equal(data.totalAssetsSatang, 100000);
  // The month's savings in สรุป: 400 in, 100 + 300 (returned on close) out.
  const pl = ok(c.getProfitLoss({ businessId: 'household', month: '2026-12' }));
  assert.deepEqual(JSON.parse(JSON.stringify(pl.savings)), { deposit: [400], withdraw: [400], afterSavings: [1000] });
});

test('getSavings gives cash, savings and total assets for the ออมเงิน tab', () => {
  const { c } = subject();
  ok(c.setOpeningCash({ businessId: 'household', amountSatang: 10000 }));
  tx(c, 'household', 'income', 500, '2026-12-01');
  entry(c, goal(c), 'deposit', 20000);
  const data = ok(c.getSavings({ businessId: 'household' }));
  assert.equal(data.totalSatang, 20000);
  assert.equal(data.cashSatang, 40000);
  assert.equal(data.totalAssetsSatang, 60000);
  const all = ok(c.getSavings({ businessId: 'ALL' }));
  assert.equal(all.cashSatang, 40000);
});

test('setOpeningCash: owner only, 0 or more, empty is 0, one row per business', () => {
  const { c, spreadsheet, state } = subject();
  ok(c.setOpeningCash({ businessId: 'household', amountSatang: 123456 }));
  ok(c.setOpeningCash({ businessId: 'household', amountSatang: 200000 }));
  const rows = () => spreadsheet.getSheetByName('savings')!.values.filter((row) => row[2] === 'opening');
  assert.equal(rows().length, 1);
  assert.equal(rows()[0][0], 'opening:household');
  assert.equal(ok(c.getAdminData()).businesses.find((item) => item.id === 'household')!.openingCashSatang, 200000);
  assert.equal(ok(c.getAdminData()).businesses.find((item) => item.id === 'shop')!.openingCashSatang, 0);
  ok(c.setOpeningCash({ businessId: 'household', amountSatang: null }));
  assert.equal(rows().length, 1);
  assert.equal(dashboard(c).balances.cashSatang, 0);
  assert.equal(failure(c.setOpeningCash({ businessId: 'household', amountSatang: -1 })), 'VALIDATION_ERROR');
  assert.equal(failure(c.setOpeningCash({ businessId: 'household', amountSatang: 1.5 })), 'VALIDATION_ERROR');
  assert.equal(failure(c.setOpeningCash({ businessId: 'nope', amountSatang: 1 })), 'VALIDATION_ERROR');
  state.email = 'member@example.com';
  assert.equal(failure(c.setOpeningCash({ businessId: 'household', amountSatang: 1 })), 'UNAUTHORIZED');
});

test('สรุป: savings in, out and after savings by business; ALL; payment rows unchanged', () => {
  const { c } = subject();
  tx(c, 'household', 'income', 1000, '2026-12-01');
  tx(c, 'household', 'expense', 100, '2026-12-02', { paymentMethod: 'transfer' });
  tx(c, 'shop', 'income', 300, '2026-12-02');
  const hh = goal(c);
  entry(c, hh, 'deposit', 50000, '2026-11-30'); // last month: not in December
  entry(c, hh, 'deposit', 20000, '2026-12-05');
  entry(c, hh, 'withdraw', 5000, '2026-12-06');
  entry(c, goal(c, 'shop'), 'deposit', 10000, '2026-12-07');
  const before = JSON.stringify(ok(c.getProfitLoss({ businessId: 'ALL', month: '2026-12' })).byPayment);
  const all = ok(c.getProfitLoss({ businessId: 'ALL', month: '2026-12' }));
  assert.deepEqual(all.columns.map((column) => column.businessId), ['household', 'shop']);
  assert.deepEqual(JSON.parse(JSON.stringify(all.savings)), { deposit: [200, 100], withdraw: [50, 0], afterSavings: [750, 200] });
  assert.equal(JSON.stringify(all.byPayment), before);
  assert.deepEqual(JSON.parse(JSON.stringify(all.byPayment.map((row) => [row.method, row.income, row.expense]))), [['cash', 1300, 0], ['transfer', 0, 100]]);
  const one = ok(c.getProfitLoss({ businessId: 'shop', month: '2026-12' }));
  assert.deepEqual(JSON.parse(JSON.stringify(one.savings)), { deposit: [100], withdraw: [0], afterSavings: [200] });
});

test('without the savings sheet: balances are income less expense and the savings rows are zero', () => {
  const { c } = subject({ withoutSavingsSheet: true });
  tx(c, 'household', 'income', 100, '2026-12-01');
  tx(c, 'household', 'expense', 40, '2026-12-01');
  const data = dashboard(c);
  assert.deepEqual(JSON.parse(JSON.stringify(data.balances)), { cashSatang: 6000, savingsSatang: 0, totalAssetsSatang: 6000 });
  assert.equal(data.periodSavingsSatang, 0);
  const pl = ok(c.getProfitLoss({ businessId: 'household', month: '2026-12' }));
  assert.deepEqual(JSON.parse(JSON.stringify(pl.savings)), { deposit: [0], withdraw: [0], afterSavings: [60] });
  assert.equal(ok(c.getAdminData()).businesses[0].openingCashSatang, 0);
  assert.equal(failure(c.setOpeningCash({ businessId: 'household', amountSatang: 1 })), 'SCHEMA_UPDATE_REQUIRED');
});
