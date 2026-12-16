import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { loadAppsScript } from './helpers/apps-script-env.ts';
import { addWorkshop } from './helpers/workshop.ts';
import { FakeSpreadsheet, createSpreadsheetApp, createSheetsService } from './helpers/fake-spreadsheet.ts';

// P9-M6: editing and deleting passbook rows (docs/25 25.13, decisions M6-Q1..Q7 = A).
const src = (name: string) => path.resolve(import.meta.dirname, '..', 'dist', name);
const FILES = ['Config.js', 'SheetRepo.js', 'ApiResponse.js', 'AuthService.js', 'MasterService.js', 'GeneralSettings.js', 'AiProviders.js',
  'AiProviderAnthropic.js', 'AiProviderGemini.js', 'AiProviderOpenAiCompat.js', 'TransactionService.js', 'DateService.js', 'DashboardService.js',
  'ReceiptCalculation.js', 'ReceiptService.js', 'SavingsService.js'];

function subject() {
  const spreadsheet = new FakeSpreadsheet();
  let uuid = 0;
  let clock = 0;
  const state = { email: 'owner@example.com', today: '2026-12-10' };
  const c = loadAppsScript(FILES.map(src), {
    SpreadsheetApp: createSpreadsheetApp(spreadsheet),
    Sheets: createSheetsService(spreadsheet),
    Session: { getActiveUser: () => ({ getEmail: () => state.email }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    DriveApp: { getFolderById: () => ({}) },
    Utilities: {
      getUuid: () => `00000000-0000-4000-8000-${String(++uuid).padStart(12, '0')}`,
      formatDate: (_date: Date, _zone: string, pattern: string) => pattern === 'yyyy-MM-dd' ? state.today : `${state.today}T10:${String(Math.floor(clock / 60) % 60).padStart(2, '0')}:${String(clock++ % 60).padStart(2, '0')}+07:00`,
      newBlob: (bytes: unknown, mime: string, name: string) => ({ bytes, mime, name }), base64Decode: (value: string) => value
    },
    console: { log() {}, error() {}, warn() {} }
  });
  c.initializeSheets_();
  addWorkshop(c);
  c.updateRow_('settings', 'drive_root_folder_id', { value: 'root' });
  c.appendRow_('users', { email: 'member@example.com', displayName: 'Member', role: 'member', active: true });
  return { c, state };
}
type Context = ReturnType<typeof subject>['c'];

const ok = <T>(response: ApiResponse<T>): T => { assert.equal(response.ok, true, JSON.stringify(response)); return (response as ApiSuccess<T>).data; };
const failure = (response: ApiResponse<unknown>) => { assert.equal(response.ok, false); return (response as ApiFailure).error; };
let requestNo = 0;
const requestId = () => `33333333-3333-4333-8333-${String(++requestNo).padStart(12, '0')}`;
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value));

function goal(c: Context, businessId = 'household') {
  return ok(c.createSavingsGoal({ businessId, name: 'เที่ยว', requestId: requestId() })).id;
}
// expenses: old data (M3), a withdrawal saved with its expenses as the withdrawal form wrote it before P9-M7.
function entry(c: Context, goalId: string, kind: 'deposit' | 'withdraw', amountSatang: number, date = '2026-12-05', expenses?: { amount: string; vendor?: string; [key: string]: unknown }[]) {
  const id = ok(c.createSavingsEntry({ kind, goalId, amountSatang, date, note: '', requestId: requestId() })).id;
  if (expenses) {
    c.updateRow_('savings', id, { source: 'expense' });
    expenses.forEach((line) => {
      const expenseId = ok(c.createTransaction({ requestId: requestId(), businessId: 'household', type: 'expense', date, amount: Number(line.amount), categoryId: 'hh_food',
        vendor: line.vendor || '', note: '', paymentMethod: 'cash', inputMethod: 'manual' })).id;
      oldLink(c, goalId, id, expenseId, Math.round(Number(line.amount) * 100), date);
    });
  }
  return id;
}
// A link row as M3 wrote it; withdrawId '' is the cash part.
function oldLink(c: Context, goalId: string, withdrawId: string, transactionId: string, amountSatang: number, date: string) {
  c.appendRow_('savings', { id: `link-${requestId()}`, businessId: 'household', kind: 'link', goalId, date, amountSatang, source: 'manual', withdrawId, transactionId,
    createdBy: 'owner@example.com', createdAt: 'x', updatedAt: 'x', status: 'active' });
}
const usedSatang = (c: Context, withdrawId: string) => links(c).filter((link) => link.withdrawId === withdrawId).reduce((sum, link) => sum + link.amountSatang, 0);
const shown = (c: Context, id: string) => ok(c.getSavings({ businessId: 'ALL' })).entries.find((item) => item.id === id);
const update = (c: Context, id: string, change: Partial<UpdateSavingsEntryPayload>) => {
  const current = shown(c, id)!;
  return c.updateSavingsEntry({ id, expectedUpdatedAt: current.updatedAt, amountSatang: current.amountSatang, date: current.date, note: current.note, ...change });
};
const remove = (c: Context, id: string) => c.deleteSavingsEntry({ id, expectedUpdatedAt: shown(c, id)!.updatedAt });
function links(c: Context) {
  return c.readAll_('savings').filter((row: SavingsRow) => row.kind === 'link' && row.status === 'active')
    .map((row: SavingsRow) => ({ goalId: row.goalId, withdrawId: row.withdrawId, transactionId: row.transactionId, amountSatang: Number(row.amountSatang) }))
    .sort((left, right) => (left.transactionId + left.withdrawId < right.transactionId + right.withdrawId ? -1 : 1));
}
const activeTransactions = (c: Context) => plain(c.readAll_('transactions').filter((row: TransactionRow) => row.status === 'active')
  .map((row: TransactionRow) => ({ id: row.id, amount: Number(row.amount), date: row.date, businessId: row.businessId })));

// Home (ALL and each business), สรุป and the เงินออม tab, as the screens get them.
function numbers(c: Context, month = '2026-12') {
  const view = (businessId: string) => {
    const home = ok(c.getDashboard({ businessId, range: 'month', anchorDate: month + '-10' }));
    const summary = ok(c.getProfitLoss({ businessId, month }));
    const tab = ok(c.getSavings({ businessId }));
    // สรุป has one column per business; the ALL view adds them up.
    const total = (row: number[]) => row.reduce((sum, value) => sum + value, 0);
    return { income: home.summary.income, expense: home.summary.expense, net: home.summary.net, cash: home.balances!.cashSatang, savings: home.balances!.savingsSatang,
      assets: home.balances!.totalAssetsSatang, deposit: total(summary.savings.deposit), withdraw: total(summary.savings.withdraw), after: total(summary.savings.afterSavings),
      tab: [tab.totalSatang, tab.cashSatang, tab.totalAssetsSatang] };
  };
  return plain({ ALL: view('ALL'), household: view('household') });
}
type Numbers = ReturnType<typeof numbers>['ALL'];
// The direction 25.13.8 gives: a deposit up by d moves savings +d and cash -d; a withdrawal is the other way. Income,
// expense, net and total assets never move.
function assertMoved(before: Numbers, after: Numbers, depositDelta: number, withdrawDelta: number) {
  const saved = depositDelta - withdrawDelta;
  assert.equal(after.income, before.income); assert.equal(after.expense, before.expense); assert.equal(after.net, before.net);
  assert.equal(after.assets, before.assets);
  assert.equal(after.savings, before.savings + saved);
  assert.equal(after.cash, before.cash - saved);
  assert.equal(Math.round(after.deposit * 100), Math.round(before.deposit * 100) + depositDelta);
  assert.equal(Math.round(after.withdraw * 100), Math.round(before.withdraw * 100) + withdrawDelta);
  assert.equal(Math.round(after.after * 100), Math.round(before.after * 100) - saved);
  assert.deepEqual(after.tab, [before.tab[0] + saved, before.tab[1] - saved, before.tab[2]]);
}

test('a deposit can be edited (amount, date, reason) and deleted; getSavings gives updatedAt and canEdit', () => {
  const { c } = subject();
  const g = goal(c);
  const d = entry(c, g, 'deposit', 50000);
  const before = shown(c, d)!;
  assert.equal(before.canEdit, true);
  assert.ok(before.updatedAt);
  ok(update(c, d, { amountSatang: 60000, date: '2026-12-04', note: 'แก้' }));
  const after = shown(c, d)!;
  assert.deepEqual([after.amountSatang, after.date, after.note, after.kind, after.goalId], [60000, '2026-12-04', 'แก้', 'deposit', g]);
  assert.notEqual(after.updatedAt, before.updatedAt);
  ok(remove(c, d));
  assert.equal(shown(c, d), undefined);
  assert.equal(c.readAll_('savings').find((row: SavingsRow) => row.id === d)!.status, 'deleted');
});

test('stale updatedAt is a conflict; deleting a deleted row again succeeds; bad input and future dates are refused', () => {
  const { c } = subject();
  const g = goal(c);
  const d = entry(c, g, 'deposit', 50000);
  const stale = shown(c, d)!.updatedAt;
  ok(update(c, d, { amountSatang: 40000 }));
  assert.equal(failure(c.updateSavingsEntry({ id: d, expectedUpdatedAt: stale, amountSatang: 1, date: '2026-12-05', note: '' })).code, 'CONFLICT');
  assert.equal(failure(c.deleteSavingsEntry({ id: d, expectedUpdatedAt: stale })).code, 'CONFLICT');
  const current = shown(c, d)!.updatedAt;
  ok(c.deleteSavingsEntry({ id: d, expectedUpdatedAt: current }));
  ok(c.deleteSavingsEntry({ id: d, expectedUpdatedAt: current }));
  assert.equal(failure(c.updateSavingsEntry({ id: d, expectedUpdatedAt: current, amountSatang: 1, date: '2026-12-05', note: '' })).code, 'NOT_FOUND');
  const e = entry(c, g, 'deposit', 50000);
  for (const change of [{ amountSatang: 0 }, { amountSatang: 1.5 }, { date: '2026-12-11' }, { date: '2026-13-01' }, { note: 'x'.repeat(501) }]) {
    assert.equal(failure(update(c, e, change)).code, 'VALIDATION_ERROR', JSON.stringify(change));
  }
  assert.equal(failure(c.deleteSavingsEntry({ id: 'nope', expectedUpdatedAt: 'x' })).code, 'NOT_FOUND');
});

test('goal rows, links, goal_close rows and rows of a deleted goal cannot be edited', () => {
  const { c } = subject();
  const g = goal(c);
  entry(c, g, 'deposit', 50000);
  const w = entry(c, g, 'withdraw', 20000, '2026-12-06', [{ requestId: requestId(), categoryId: 'hh_food', amount: '100', vendor: '' }]);
  const link = c.readAll_('savings').find((row: SavingsRow) => row.kind === 'link')!;
  const goalRow = c.readAll_('savings').find((row: SavingsRow) => row.kind === 'goal')!;
  for (const row of [link, goalRow]) {
    assert.equal(failure(c.updateSavingsEntry({ id: row.id, expectedUpdatedAt: row.updatedAt, amountSatang: 1, date: '2026-12-05', note: '' })).code, 'NOT_FOUND');
    assert.equal(failure(c.deleteSavingsEntry({ id: row.id, expectedUpdatedAt: row.updatedAt })).code, 'NOT_FOUND');
  }
  const kept = shown(c, w)!;
  ok(c.deleteSavingsGoal({ id: g, expectedUpdatedAt: goalRow.updatedAt }));
  const close = c.readAll_('savings').find((row: SavingsRow) => row.source === 'goal_close')!;
  assert.equal(failure(c.deleteSavingsEntry({ id: close.id, expectedUpdatedAt: close.updatedAt })).code, 'NOT_FOUND');
  const error = failure(c.updateSavingsEntry({ id: w, expectedUpdatedAt: kept.updatedAt, amountSatang: 1000, date: kept.date, note: '' }));
  assert.deepEqual([error.code, error.message], ['NOT_FOUND', 'ไม่พบเป้าหมายนี้']);
  assert.equal(failure(c.deleteSavingsEntry({ id: w, expectedUpdatedAt: kept.updatedAt })).code, 'NOT_FOUND');
});

test('M6-Q6: members edit their own rows only, the owner every row; auto rows are the owner\'s only', () => {
  const { c, state } = subject();
  const g = goal(c);
  const ownerRow = entry(c, g, 'deposit', 50000);
  state.email = 'member@example.com';
  const memberRow = entry(c, g, 'deposit', 10000);
  c.appendRow_('savings', { id: 'auto-1', businessId: 'household', kind: 'deposit', goalId: g, date: '2026-12-01', amountSatang: 1000, source: 'auto',
    createdBy: 'member@example.com', createdAt: 't', updatedAt: 't', status: 'active' });
  assert.deepEqual([shown(c, ownerRow)!.canEdit, shown(c, memberRow)!.canEdit, shown(c, 'auto-1')!.canEdit], [false, true, false]);
  assert.equal(failure(update(c, ownerRow, { amountSatang: 1 })).code, 'UNAUTHORIZED');
  assert.equal(failure(remove(c, ownerRow)).code, 'UNAUTHORIZED');
  assert.equal(failure(remove(c, 'auto-1')).code, 'UNAUTHORIZED');
  ok(update(c, memberRow, { amountSatang: 12000 }));
  state.email = 'owner@example.com';
  assert.deepEqual([shown(c, ownerRow)!.canEdit, shown(c, memberRow)!.canEdit, shown(c, 'auto-1')!.canEdit], [true, true, true]);
  ok(update(c, memberRow, { note: 'เจ้าของแก้' }));
  ok(remove(c, 'auto-1'));
  ok(remove(c, memberRow));
  // Deleting a deleted row again still checks the right: the member gets no success for someone else's row.
  const gone = c.readAll_('savings').find((row: SavingsRow) => row.id === ownerRow)!;
  ok(c.deleteSavingsEntry({ id: ownerRow, expectedUpdatedAt: gone.updatedAt }));
  state.email = 'member@example.com';
  assert.equal(failure(c.deleteSavingsEntry({ id: ownerRow, expectedUpdatedAt: 'x' })).code, 'UNAUTHORIZED');
});

test('M6-Q5: a change that takes the balance below zero on any day is refused with the day and the shortfall; others pass', () => {
  const { c } = subject();
  const g = goal(c);
  const d1 = entry(c, g, 'deposit', 50000, '2026-12-01');
  const w1 = entry(c, g, 'withdraw', 30000, '2026-12-05');
  const d2 = entry(c, g, 'deposit', 40000, '2026-12-08');
  const refused = (response: ApiResponse<unknown>, message: string) => { const error = failure(response); assert.deepEqual([error.code, error.message], ['INSUFFICIENT_SAVINGS', message]); };
  refused(update(c, d1, { amountSatang: 20000 }), 'ยอดเงินออมไม่พอ (ขาด ฿100 ณ วันที่ 05/12)');
  refused(remove(c, d1), 'ยอดเงินออมไม่พอ (ขาด ฿300 ณ วันที่ 05/12)');
  refused(update(c, d1, { date: '2026-12-06' }), 'ยอดเงินออมไม่พอ (ขาด ฿300 ณ วันที่ 05/12)');
  refused(update(c, w1, { amountSatang: 50001 }), 'ยอดเงินออมไม่พอ (ขาด ฿0.01 ณ วันที่ 05/12)');
  refused(update(c, w1, { date: '2026-11-30' }), 'ยอดเงินออมไม่พอ (ขาด ฿300 ณ วันที่ 30/11)');
  // Two days short: the first day is named with the largest shortfall, so putting that much back by then is enough.
  const w2 = entry(c, g, 'withdraw', 50000, '2026-12-08');
  refused(update(c, d1, { date: '2026-12-09' }), 'ยอดเงินออมไม่พอ (ขาด ฿400 ณ วันที่ 05/12)');
  ok(remove(c, w2));
  // The end of the day counts: a deposit moved to the withdrawal's day still covers it.
  ok(update(c, d1, { date: '2026-12-05' }));
  ok(update(c, w1, { amountSatang: 50000 }));
  ok(update(c, d2, { amountSatang: 1 }));
  ok(remove(c, d2));
  assert.equal(shown(c, w1)!.balanceAfterSatang, 0);
});

test('editing and deleting rows moves home, สรุป and the tab the way 25.13.8 says; total assets never move', () => {
  const { c } = subject();
  ok(c.createTransaction({ requestId: requestId(), businessId: 'household', type: 'income', date: '2026-12-02', amount: 2000, categoryId: 'hh_salary', vendor: '', note: '', paymentMethod: 'cash', inputMethod: 'manual' }));
  const g = goal(c);
  const d = entry(c, g, 'deposit', 50000, '2026-12-03');
  const w = entry(c, g, 'withdraw', 10000, '2026-12-06');
  let before = numbers(c);
  ok(update(c, d, { amountSatang: 70000 }));
  let after = numbers(c);
  assertMoved(before.ALL, after.ALL, 20000, 0); assertMoved(before.household, after.household, 20000, 0);
  before = after;
  ok(update(c, w, { amountSatang: 15000 }));
  after = numbers(c);
  assertMoved(before.ALL, after.ALL, 0, 5000); assertMoved(before.household, after.household, 0, 5000);
  before = after;
  ok(remove(c, w));
  after = numbers(c);
  assertMoved(before.ALL, after.ALL, 0, -15000); assertMoved(before.household, after.household, 0, -15000);
  before = after;
  ok(update(c, d, { amountSatang: 40000 }));
  after = numbers(c);
  assertMoved(before.ALL, after.ALL, -30000, 0);
  before = after;
  ok(remove(c, d));
  after = numbers(c);
  assertMoved(before.ALL, after.ALL, -40000, 0);
});

test('moving a row to another month moves both months of สรุป the opposite ways; totals up to today stay', () => {
  const { c } = subject();
  const g = goal(c);
  const d = entry(c, g, 'deposit', 50000, '2026-12-03');
  const before = { dec: numbers(c, '2026-12').ALL, nov: numbers(c, '2026-11').ALL };
  ok(update(c, d, { date: '2026-11-20' }));
  const after = { dec: numbers(c, '2026-12').ALL, nov: numbers(c, '2026-11').ALL };
  assert.equal(Math.round((after.dec.deposit - before.dec.deposit) * 100), -50000);
  assert.equal(Math.round((after.nov.deposit - before.nov.deposit) * 100), 50000);
  assert.equal(Math.round((after.dec.after - before.dec.after) * 100), 50000);
  assert.equal(Math.round((after.nov.after - before.nov.after) * 100), -50000);
  assert.deepEqual([after.dec.cash, after.dec.savings, after.dec.assets, after.dec.tab], [before.dec.cash, before.dec.savings, before.dec.assets, before.dec.tab]);
});

test('M6-Q2: a withdrawal cut below what its expenses used moves the newest links to cash; the expenses do not change', () => {
  const { c } = subject();
  const g = goal(c);
  entry(c, g, 'deposit', 100000, '2026-12-01');
  const w = entry(c, g, 'withdraw', 50000, '2026-12-05');
  const first = ok(c.createTransaction({ requestId: requestId(), businessId: 'household', type: 'expense', date: '2026-12-06', amount: 200, categoryId: 'hh_food', vendor: '', note: '', paymentMethod: 'cash', inputMethod: 'manual' })).id;
  const second = ok(c.createTransaction({ requestId: requestId(), businessId: 'household', type: 'expense', date: '2026-12-07', amount: 250, categoryId: 'hh_food', vendor: '', note: '', paymentMethod: 'cash', inputMethod: 'manual' })).id;
  const transactions = activeTransactions(c);
  // Old data: M3 linked both expenses to the withdrawal.
  oldLink(c, g, w, first, 20000, '2026-12-06');
  oldLink(c, g, w, second, 25000, '2026-12-07');
  assert.equal(usedSatang(c, w), 45000);
  // Raising it or changing only the date and reason leaves the links alone.
  const untouched = plain(c.readAll_('savings').filter((row: SavingsRow) => row.kind === 'link'));
  ok(update(c, w, { amountSatang: 60000, note: 'เพิ่ม' }));
  assert.deepEqual(plain(c.readAll_('savings').filter((row: SavingsRow) => row.kind === 'link')), untouched);
  const before = numbers(c);
  ok(update(c, w, { amountSatang: 30000 }));
  assert.deepEqual(links(c), [
    { goalId: g, withdrawId: w, transactionId: first, amountSatang: 20000 },
    { goalId: g, withdrawId: '', transactionId: second, amountSatang: 15000 },
    { goalId: g, withdrawId: w, transactionId: second, amountSatang: 10000 }
  ].sort((left, right) => (left.transactionId + left.withdrawId < right.transactionId + right.withdrawId ? -1 : 1)));
  assert.equal(usedSatang(c, w), 30000);
  assert.deepEqual(activeTransactions(c), transactions);
  assertMoved(before.ALL, numbers(c).ALL, 0, -30000);
  ok(update(c, w, { amountSatang: 15000 }));
  assert.deepEqual(links(c).filter((link) => link.withdrawId === w), [{ goalId: g, withdrawId: w, transactionId: first, amountSatang: 15000 }]);
  assert.equal(links(c).filter((link) => !link.withdrawId).reduce((sum, link) => sum + link.amountSatang, 0), 30000);
  assert.deepEqual(activeTransactions(c), transactions);
});

test('M6-Q3/Q4: deleting a withdrawal keeps its expenses and turns its links into cash links of the same goal', () => {
  const { c } = subject();
  const g = goal(c);
  entry(c, g, 'deposit', 100000, '2026-12-01');
  const w = entry(c, g, 'withdraw', 40000, '2026-12-05', [
    { requestId: requestId(), categoryId: 'hh_food', amount: '150', vendor: 'ก' }, { requestId: requestId(), categoryId: 'hh_food', amount: '100', vendor: 'ข' }]);
  const transactions = activeTransactions(c);
  assert.equal(transactions.length, 2);
  const before = numbers(c);
  ok(remove(c, w));
  assert.deepEqual(activeTransactions(c), transactions);
  assert.deepEqual(links(c).map((link) => [link.goalId, link.withdrawId, link.amountSatang]).sort(), [[g, '', 10000], [g, '', 15000]]);
  assertMoved(before.ALL, numbers(c).ALL, 0, -40000);
  // Old links no longer mark the expense (25.14.2): an edit opens without ใช้เงินออม.
  assert.equal(ok(c.getSavingsUsage({ transactionId: transactions[0].id })).selectedGoalId, '');
});
