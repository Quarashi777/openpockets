import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { loadAppsScript } from './helpers/apps-script-env.ts';
import { addWorkshop } from './helpers/workshop.ts';
import { FakeSpreadsheet, createSpreadsheetApp, createSheetsService } from './helpers/fake-spreadsheet.ts';

// P9-M7: an expense paid from savings (ใช้เงินออม) makes its own withdrawal from the goal (docs/25 25.14). Withdrawn money
// is plain cash: nothing tracks which withdrawal paid which expense.
const src = (name: string) => path.resolve(import.meta.dirname, '..', 'dist', name);
const FILES = ['Config.js', 'SheetRepo.js', 'ApiResponse.js', 'AuthService.js', 'MasterService.js', 'GeneralSettings.js', 'AiProviders.js',
  'AiProviderAnthropic.js', 'AiProviderGemini.js', 'AiProviderOpenAiCompat.js', 'TransactionService.js', 'DateService.js', 'DashboardService.js',
  'ReceiptCalculation.js', 'ReceiptService.js', 'SavingsService.js'];

function subject() {
  const spreadsheet = new FakeSpreadsheet();
  let uuid = 0;
  let clock = 0;
  const state = { email: 'owner@example.com', today: '2026-12-10' };
  const files: { trashed: boolean }[] = [];
  const folder = (): Record<string, unknown> => ({ getId: () => 'f', getFoldersByName: () => ({ hasNext: () => false }), createFolder: () => folder(),
    createFile: () => { const file = { trashed: false, getId: () => 'file' + files.length, getUrl: () => 'https://drive.test/file', setTrashed(value: boolean) { file.trashed = value; } }; files.push(file); return file; } });
  const c = loadAppsScript(FILES.map(src), {
    SpreadsheetApp: createSpreadsheetApp(spreadsheet),
    Sheets: createSheetsService(spreadsheet),
    Session: { getActiveUser: () => ({ getEmail: () => state.email }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    DriveApp: { getFolderById: () => folder() },
    Utilities: {
      getUuid: () => `00000000-0000-4000-8000-${String(++uuid).padStart(12, '0')}`,
      formatDate: (_date: Date, _zone: string, pattern: string) => pattern === 'yyyy-MM-dd' ? state.today : `${state.today}T10:00:${String(clock++ % 60).padStart(2, '0')}+07:00`,
      newBlob: (bytes: unknown, mime: string, name: string) => ({ bytes, mime, name }), base64Decode: (value: string) => value
    },
    console: { log() {}, error() {}, warn() {} }
  });
  c.initializeSheets_();
  addWorkshop(c);
  c.updateRow_('settings', 'drive_root_folder_id', { value: 'root' });
  c.appendRow_('users', { email: 'member@example.com', displayName: 'Member', role: 'member', active: true });
  return { c, spreadsheet, state };
}
type Context = ReturnType<typeof subject>['c'];

const ok = <T>(response: ApiResponse<T>): T => { assert.equal(response.ok, true, JSON.stringify(response)); return (response as ApiSuccess<T>).data; };
const failure = (response: ApiResponse<unknown>) => { assert.equal(response.ok, false); return (response as ApiFailure).error.code; };
let requestNo = 0;
const requestId = () => `22222222-2222-4222-8222-${String(++requestNo).padStart(12, '0')}`;
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value));


function goal(c: Context, businessId = 'household') {
  return ok(c.createSavingsGoal({ businessId, name: 'เที่ยว', requestId: requestId() })).id;
}
function entry(c: Context, goalId: string, kind: 'deposit' | 'withdraw', amountSatang: number, date = '2026-12-05') {
  return ok(c.createSavingsEntry({ kind, goalId, amountSatang, date, note: '', requestId: requestId() })).id;
}
function expense(c: Context, amount: number, extra: Partial<TransactionPayload> = {}) {
  return c.createTransaction({ requestId: requestId(), businessId: 'household', type: 'expense', date: '2026-12-08', amount, categoryId: 'hh_food',
    vendor: 'ร้าน', note: '', paymentMethod: 'cash', inputMethod: 'manual', ...extra });
}
// The withdrawals made for expenses (source spend), as the sheet holds them.
function spends(c: Context) {
  return plain(c.readAll_('savings').filter((row: SavingsRow) => row.kind === 'withdraw' && row.source === 'spend' && row.status === 'active')
    .map((row: SavingsRow) => ({ goalId: row.goalId, transactionId: row.transactionId, date: row.date, amountSatang: Number(row.amountSatang), createdBy: row.createdBy })));
}
const spendRowIds = (c: Context) => c.readAll_('savings').filter((row: SavingsRow) => row.source === 'spend' && row.status === 'active').map((row: SavingsRow) => row.id);
const usage = (c: Context, transactionId?: string) => ok(c.getSavingsUsage(transactionId ? { transactionId } : {}));
const available = (c: Context, goalId: string, transactionId?: string) => usage(c, transactionId).goals.find((item) => item.id === goalId)!.availableSatang;
const balance = (c: Context, goalId: string) => ok(c.getSavings({ businessId: 'ALL' })).goals.find((item) => item.id === goalId)!.balanceSatang;
const row = (c: Context, id: string) => c.readAll_('transactions').find((item: TransactionRow) => item.id === id)!;
const edit = (c: Context, id: string, patch: Partial<TransactionPatch>) => c.updateTransaction(id, { expectedUpdatedAt: row(c, id).updatedAt, ...patch } as TransactionPatch);
const shownEntry = (c: Context, id: string) => ok(c.getSavings({ businessId: 'ALL' })).entries.find((item) => item.id === id);

// Home (ทั้งหมด), สรุป and the เงินออม tab, as the screens get them; amounts in satang.
function numbers(c: Context) {
  const home = ok(c.getDashboard({ businessId: 'ALL', range: 'month', anchorDate: '2026-12-10' }));
  const summary = ok(c.getProfitLoss({ businessId: 'ALL', month: '2026-12' }));
  const tab = ok(c.getSavings({ businessId: 'ALL' }));
  const total = (values: number[]) => Math.round(values.reduce((sum, value) => sum + value, 0) * 100);
  return plain({ income: Math.round(home.summary.income * 100), expense: Math.round(home.summary.expense * 100), cash: home.balances!.cashSatang,
    savings: home.balances!.savingsSatang, assets: home.balances!.totalAssetsSatang, deposit: total(summary.savings.deposit), withdraw: total(summary.savings.withdraw),
    after: total(summary.savings.afterSavings), tab: [tab.totalSatang, tab.cashSatang, tab.totalAssetsSatang] });
}
type Numbers = ReturnType<typeof numbers>;
// The way an expense of x paid w from savings moves the numbers: expense +x, withdrawals +w, savings -w, cash -(x-w),
// total assets -x. A plain withdrawal is the same with x = 0: total assets do not move.
function assertSpent(before: Numbers, after: Numbers, expenseSatang: number, withdrawSatang: number) {
  assert.equal(after.income, before.income);
  assert.equal(after.expense, before.expense + expenseSatang);
  assert.equal(after.withdraw, before.withdraw + withdrawSatang);
  assert.equal(after.deposit, before.deposit);
  assert.equal(after.savings, before.savings - withdrawSatang);
  assert.equal(after.cash, before.cash - (expenseSatang - withdrawSatang));
  assert.equal(after.assets, before.assets - expenseSatang);
  assert.equal(after.after, before.after - expenseSatang + withdrawSatang);
  assert.deepEqual(after.tab, [after.savings, after.cash, after.assets]);
}

test('enough savings: the expense withdraws its whole amount from the goal; the expense knows its goal', () => {
  const { c } = subject();
  const g = goal(c);
  entry(c, g, 'deposit', 50000);
  const id = ok(expense(c, 200, { savingsGoalId: g })).id;
  assert.deepEqual(spends(c), [{ goalId: g, transactionId: id, date: '2026-12-08', amountSatang: 20000, createdBy: 'owner@example.com' }]);
  assert.equal(balance(c, g), 30000);
  assert.equal(usage(c, id).selectedGoalId, g);
  // The form adds the expense's own withdrawal back to what it may use; a new expense sees the balance.
  assert.equal(available(c, g, id), 50000);
  assert.equal(available(c, g), 30000);
  // No link rows any more.
  assert.equal(c.readAll_('savings').filter((item: SavingsRow) => item.kind === 'link').length, 0);
});

test('short of savings: withdraws what the goal has and the rest is cash; at exactly 0 nothing is withdrawn and no goal is kept', () => {
  const { c } = subject();
  const g = goal(c);
  entry(c, g, 'deposit', 10000);
  const short = ok(expense(c, 300, { savingsGoalId: g })).id;
  assert.deepEqual(spends(c).map((item) => [item.transactionId, item.amountSatang]), [[short, 10000]]);
  assert.equal(balance(c, g), 0);
  const zero = ok(expense(c, 50, { savingsGoalId: g })).id;
  assert.equal(row(c, zero).status, 'active');
  assert.deepEqual(spends(c).map((item) => item.transactionId), [short]);
  assert.equal(usage(c, zero).selectedGoalId, '');
  assert.equal(available(c, g), 0);
});

test('a back-dated expense withdraws no more than keeps every later day of the passbook at or above zero', () => {
  const { c } = subject();
  const g = goal(c);
  entry(c, g, 'deposit', 10000, '2026-12-01');
  entry(c, g, 'withdraw', 8000, '2026-12-09');
  ok(expense(c, 100, { savingsGoalId: g, date: '2026-12-05' }));
  assert.deepEqual(spends(c).map((item) => [item.date, item.amountSatang]), [['2026-12-05', 2000]]);
  assert.equal(balance(c, g), 0);
});

test('editing the amount or date makes the withdrawal again; other fields keep the row; clearing, moving and deleting give the money back', () => {
  const { c } = subject();
  const g = goal(c);
  entry(c, g, 'deposit', 50000);
  const id = ok(expense(c, 200, { savingsGoalId: g })).id;
  const first = spendRowIds(c);
  ok(edit(c, id, { vendor: 'ร้านใหม่', note: 'แก้', savingsGoalId: g }));
  assert.deepEqual(spendRowIds(c), first);
  ok(edit(c, id, { amount: 600, savingsGoalId: g }));
  assert.deepEqual(spends(c).map((item) => item.amountSatang), [50000]);
  assert.equal(balance(c, g), 0);
  ok(edit(c, id, { amount: 150, savingsGoalId: g }));
  assert.deepEqual(spends(c).map((item) => item.amountSatang), [15000]);
  assert.equal(balance(c, g), 35000);
  ok(edit(c, id, { date: '2026-12-09', savingsGoalId: g }));
  assert.deepEqual(spends(c).map((item) => [item.date, item.amountSatang]), [['2026-12-09', 15000]]);
  // Without savingsGoalId (the form could not load the goals) the withdrawal follows the amount with its own goal.
  ok(edit(c, id, { amount: 100 }));
  assert.deepEqual(spends(c).map((item) => [item.goalId, item.amountSatang]), [[g, 10000]]);
  // Another goal: the money goes back to the first goal and comes out of the new one.
  const g2 = goal(c);
  entry(c, g2, 'deposit', 4000);
  ok(edit(c, id, { savingsGoalId: g2 }));
  assert.deepEqual(spends(c).map((item) => [item.goalId, item.amountSatang]), [[g2, 4000]]);
  assert.deepEqual([balance(c, g), balance(c, g2)], [50000, 0]);
  ok(edit(c, id, { savingsGoalId: '' }));
  assert.deepEqual(spends(c), []);
  assert.deepEqual([balance(c, g), balance(c, g2)], [50000, 4000]);
  ok(edit(c, id, { savingsGoalId: g }));
  assert.equal(balance(c, g), 40000);
  ok(c.deleteTransaction(id, row(c, id).updatedAt));
  assert.deepEqual(spends(c), []);
  assert.equal(balance(c, g), 50000);
});

test('a partly paid expense keeps its withdrawal when only its shop or note changes, though the goal got more money; a resent save adds nothing', () => {
  const { c } = subject();
  const g = goal(c);
  entry(c, g, 'deposit', 50000, '2026-12-05');
  const request = requestId();
  const payload = { requestId: request, businessId: 'household', type: 'expense' as const, date: '2026-12-08', amount: 800, categoryId: 'hh_food',
    vendor: 'ร้าน', note: '', paymentMethod: 'cash' as const, inputMethod: 'manual' as const, savingsGoalId: g };
  const id = ok(c.createTransaction(payload)).id;
  ok(c.createTransaction(payload));
  assert.deepEqual(spends(c).map((item) => item.amountSatang), [50000]);
  entry(c, g, 'deposit', 50000, '2026-12-06');
  const kept = spendRowIds(c);
  ok(edit(c, id, { vendor: 'ร้านใหม่', note: 'แก้', categoryId: 'hh_household', savingsGoalId: g }));
  assert.deepEqual(spendRowIds(c), kept);
  assert.deepEqual(spends(c).map((item) => item.amountSatang), [50000]);
  // Changing the amount works it out again with what the goal has now.
  ok(edit(c, id, { amount: 900, savingsGoalId: g }));
  assert.deepEqual(spends(c).map((item) => item.amountSatang), [90000]);
});

test('Q2/Q3 stay: one business\'s expense with a goal of the same business; a photo receipt withdraws its total once', () => {
  const { c } = subject();
  const workshopGoal = goal(c, 'workshop');
  const g = goal(c);
  entry(c, g, 'deposit', 100000);
  const before = c.readAll_('transactions').length;
  assert.equal(failure(expense(c, 100, { savingsGoalId: workshopGoal })), 'VALIDATION_ERROR');
  assert.equal(failure(expense(c, 100, { savingsGoalId: 'missing' })), 'VALIDATION_ERROR');
  assert.equal(failure(expense(c, 100, { savingsGoalId: g, type: 'income', categoryId: 'hh_salary' })), 'VALIDATION_ERROR');
  assert.equal(failure(expense(c, 100, { savingsGoalId: g, paymentMethod: 'card', installmentMonths: 3 })), 'VALIDATION_ERROR');
  const line = (lineNo: number, businessId: string, categoryId: string, satang: number) => ({ lineNo, name: 'x', quantity: 1, unitPriceSatang: satang, baseAmountSatang: satang,
    discountSatang: 0, taxSatang: 0, taxMode: 'none', businessId, categoryId, finalAmountSatang: satang, source: 'ai' });
  const summary = (satang: number) => ({ paymentTotalSatang: satang, receiptDiscountSatang: 0, receiptTaxSatang: 0, receiptTaxMode: 'none', roundingSatang: 0 });
  const photo = (items: unknown[], satang: number) => expense(c, satang / 100, { inputMethod: 'photo', images: [{ base64: 'a', mimeType: 'image/jpeg' }], receiptSummary: summary(satang),
    items, savingsGoalId: g } as unknown as Partial<TransactionPayload>);
  assert.equal(failure(photo([line(1, 'household', 'hh_food', 10000), line(2, 'workshop', 'ws_materials', 5000)], 15000)), 'VALIDATION_ERROR');
  assert.equal(c.readAll_('transactions').length, before);
  assert.deepEqual(spends(c), []);
  const saved = ok(photo([line(1, 'household', 'hh_food', 10000), line(2, 'household', 'hh_household', 5000)], 15000));
  assert.deepEqual(spends(c).map((item) => [item.transactionId, item.amountSatang]), [[saved.transactionIds![0], 15000]]);
  assert.equal(usage(c, saved.transactionIds![saved.transactionIds!.length - 1]).selectedGoalId, g);
  // Editing the receipt (its rows are made again) keeps one withdrawal for its total.
  const id = saved.transactionIds![0];
  ok(edit(c, id, { businessId: 'household', type: 'expense', date: '2026-12-08', amount: 120, categoryId: 'hh_food', vendor: 'ร้าน', note: '', paymentMethod: 'cash',
    receiptSummary: summary(12000), items: [line(1, 'household', 'hh_food', 7000), line(2, 'household', 'hh_household', 5000)], savingsGoalId: g } as unknown as Partial<TransactionPatch>));
  const rows = c.readAll_('transactions').filter((item: TransactionRow) => item.status === 'active' && item.type === 'expense');
  assert.deepEqual(spends(c).map((item) => item.amountSatang), [12000]);
  assert.ok(rows.some((item: TransactionRow) => item.id === spends(c)[0].transactionId));
  ok(c.deleteTransaction(rows[0].id, row(c, rows[0].id).updatedAt));
  assert.deepEqual(spends(c), []);
  assert.equal(balance(c, g), 100000);
});

test('the passbook shows the expense on its withdrawal; deleting the withdrawal there keeps the expense as cash and drops the goal mark', () => {
  const { c } = subject();
  const g = goal(c);
  entry(c, g, 'deposit', 50000);
  const id = ok(expense(c, 200, { savingsGoalId: g, vendor: 'ตลาด' })).id;
  const withdrawId = spendRowIds(c)[0];
  const shown = shownEntry(c, withdrawId)!;
  assert.deepEqual([shown.source, shown.transactionId, shown.vendor, shown.canEdit], ['spend', id, 'ตลาด', true]);
  assert.equal('usedSatang' in shown, false);
  assert.equal('expenses' in shown, false);
  // The amount and the date are the expense's: the passbook may change the reason only.
  const change = (patch: Partial<UpdateSavingsEntryPayload>) => c.updateSavingsEntry({ id: withdrawId, expectedUpdatedAt: shownEntry(c, withdrawId)!.updatedAt,
    amountSatang: shown.amountSatang, date: shown.date, note: '', ...patch });
  assert.equal(failure(change({ amountSatang: 10000 })), 'VALIDATION_ERROR');
  assert.equal(failure(change({ date: '2026-12-07' })), 'VALIDATION_ERROR');
  ok(change({ note: 'ของขวัญ' }));
  const before = numbers(c);
  ok(c.deleteSavingsEntry({ id: withdrawId, expectedUpdatedAt: shownEntry(c, withdrawId)!.updatedAt }));
  assert.equal(row(c, id).status, 'active');
  assert.equal(usage(c, id).selectedGoalId, '');
  assertSpent(before, numbers(c), 0, -20000);
  // Saving the expense again without ใช้เงินออม leaves it as cash.
  ok(edit(c, id, { note: 'x', savingsGoalId: '' }));
  assert.deepEqual(spends(c), []);
});

test('members use savings for their own expenses and may delete those withdrawals; someone else\'s are not theirs to change', () => {
  const { c, state } = subject();
  const g = goal(c);
  entry(c, g, 'deposit', 50000);
  const ownerExpense = ok(expense(c, 100, { savingsGoalId: g })).id;
  state.email = 'member@example.com';
  const memberExpense = ok(expense(c, 50, { savingsGoalId: g })).id;
  assert.deepEqual(spends(c).map((item) => [item.transactionId, item.createdBy]), [[ownerExpense, 'owner@example.com'], [memberExpense, 'member@example.com']]);
  const ids = spendRowIds(c);
  assert.deepEqual(ids.map((id: string) => shownEntry(c, id)!.canEdit), [false, true]);
  assert.equal(failure(edit(c, ownerExpense, { amount: 10, savingsGoalId: g })), 'UNAUTHORIZED');
  assert.equal(failure(c.deleteSavingsEntry({ id: ids[0], expectedUpdatedAt: shownEntry(c, ids[0])!.updatedAt })), 'UNAUTHORIZED');
  ok(edit(c, memberExpense, { amount: 80, savingsGoalId: g }));
  ok(c.deleteSavingsEntry({ id: spendRowIds(c)[1], expectedUpdatedAt: shownEntry(c, spendRowIds(c)[1])!.updatedAt }));
  assert.deepEqual(spends(c).map((item) => item.transactionId), [ownerExpense]);
  // The owner editing the member's expense keeps the withdrawal the member's.
  ok(edit(c, memberExpense, { savingsGoalId: g }));
  state.email = 'owner@example.com';
  ok(edit(c, memberExpense, { amount: 90, savingsGoalId: g }));
  assert.equal(spends(c).find((item) => item.transactionId === memberExpense)!.createdBy, 'member@example.com');
});

test('home (ทั้งหมด), สรุป and the tab move the set way for every step; a plain ถอน never moves total assets; cash may go below zero', () => {
  const { c } = subject();
  ok(c.createTransaction({ requestId: requestId(), businessId: 'household', type: 'income', date: '2026-12-01', amount: 300, categoryId: 'hh_salary', vendor: '', note: '', paymentMethod: 'cash', inputMethod: 'manual' }));
  const g = goal(c);
  entry(c, g, 'deposit', 25000, '2026-12-02');
  let before = numbers(c);
  entry(c, g, 'withdraw', 5000, '2026-12-03');
  let after = numbers(c);
  assertSpent(before, after, 0, 5000);
  assert.equal(after.assets, before.assets);
  before = after;
  const id = ok(expense(c, 100, { savingsGoalId: g })).id;
  after = numbers(c);
  assertSpent(before, after, 10000, 10000);
  before = after;
  ok(edit(c, id, { amount: 400, savingsGoalId: g }));
  after = numbers(c);
  assertSpent(before, after, 30000, 10000);
  before = after;
  // The goal is empty now: the next expense is all cash, and cash goes below zero without stopping the save.
  const cashOnly = ok(expense(c, 200, { savingsGoalId: g })).id;
  after = numbers(c);
  assertSpent(before, after, 20000, 0);
  assert.ok(after.cash < 0);
  before = after;
  ok(edit(c, id, { savingsGoalId: '' }));
  after = numbers(c);
  assertSpent(before, after, 0, -20000);
  before = after;
  ok(c.deleteTransaction(cashOnly, row(c, cashOnly).updatedAt));
  after = numbers(c);
  assertSpent(before, after, -20000, 0);
});

test('old data: link rows and withdrawals saved with expenses stay, change no number, show no usage, and an edit leaves them alone', () => {
  const build = (old: boolean) => {
    const { c } = subject();
    const g = goal(c);
    entry(c, g, 'deposit', 50000, '2026-12-01');
    const w = entry(c, g, 'withdraw', 30000, '2026-12-03');
    const id = ok(expense(c, 200)).id;
    if (old) {
      // As M3 wrote them: a link to the withdrawal and a cash link (withdraw_id empty) above it.
      c.appendRow_('savings', { id: 'link-1', businessId: 'household', kind: 'link', goalId: g, date: '2026-12-08', amountSatang: 15000, source: 'manual', withdrawId: w, transactionId: id,
        createdBy: 'owner@example.com', createdAt: 'x', updatedAt: 'x', status: 'active' });
      c.appendRow_('savings', { id: 'link-2', businessId: 'household', kind: 'link', goalId: g, date: '2026-12-08', amountSatang: 5000, source: 'manual', withdrawId: '', transactionId: id,
        createdBy: 'owner@example.com', createdAt: 'x', updatedAt: 'x', status: 'active' });
      c.updateRow_('savings', w, { source: 'expense' });
    }
    return { c, g, w, id };
  };
  const old = build(true);
  assert.deepEqual(numbers(old.c), numbers(build(false).c));
  const shown = shownEntry(old.c, old.w)!;
  assert.equal('usedSatang' in shown, false);
  assert.equal('expenses' in shown, false);
  assert.equal(shown.canEdit, true);
  assert.equal(usage(old.c, old.id).selectedGoalId, '');
  const linkRows = () => plain(old.c.readAll_('savings').filter((item: SavingsRow) => item.kind === 'link'));
  const untouched = linkRows();
  ok(edit(old.c, old.id, { amount: 250, savingsGoalId: '' }));
  assert.deepEqual(linkRows(), untouched);
  // M6 still edits the old withdrawal; its links follow 25.13.3 (M6-Q2) and no number but the withdrawal's moves.
  const before = numbers(old.c);
  ok(old.c.updateSavingsEntry({ id: old.w, expectedUpdatedAt: shown.updatedAt, amountSatang: 10000, date: shown.date, note: '' }));
  assertSpent(before, numbers(old.c), 0, -20000);
  assert.equal(linkRows().filter((item: SavingsRow) => item.status === 'active' && item.withdrawId === old.w).reduce((sum: number, item: SavingsRow) => sum + Number(item.amountSatang), 0), 10000);
});

test('ถอน is a plain withdrawal: createSavingsEntry no longer takes expenses', () => {
  const { c } = subject();
  const g = goal(c);
  entry(c, g, 'deposit', 50000);
  const count = () => [c.readAll_('transactions').length, c.readAll_('savings').length];
  const before = count();
  assert.equal(failure(c.createSavingsEntry({ kind: 'withdraw', goalId: g, amountSatang: 10000, date: '2026-12-09', requestId: requestId(),
    expenses: [{ requestId: requestId(), categoryId: 'hh_food', amount: 100 }] } as unknown as CreateSavingsEntryPayload)), 'VALIDATION_ERROR');
  assert.deepEqual(count(), before);
});

test('an edit that leaves Q2/Q3 drops the withdrawal; a deleted goal\'s withdrawal is left alone so its zero balance stays', () => {
  const { c } = subject();
  const g = goal(c);
  entry(c, g, 'deposit', 50000);
  const id = ok(expense(c, 200, { savingsGoalId: g })).id;
  // Another business without savingsGoalId: no withdrawal stays on a goal of another business.
  ok(edit(c, id, { businessId: 'workshop', categoryId: 'ws_materials' }));
  assert.deepEqual(spends(c), []);
  assert.equal(failure(edit(c, id, { savingsGoalId: g })), 'VALIDATION_ERROR');
  ok(edit(c, id, { businessId: 'household', categoryId: 'hh_food', savingsGoalId: g }));
  const kept = spendRowIds(c);
  ok(c.deleteSavingsGoal({ id: g, expectedUpdatedAt: c.readAll_('savings').find((item: SavingsRow) => item.id === g)!.updatedAt }));
  const before = numbers(c);
  ok(edit(c, id, { amount: 300 }));
  ok(edit(c, id, { savingsGoalId: '' }));
  ok(c.deleteTransaction(id, row(c, id).updatedAt));
  assert.deepEqual(spendRowIds(c), kept);
  const after = numbers(c);
  assert.deepEqual([after.savings, after.cash], [before.savings, before.cash + 20000]);
});
