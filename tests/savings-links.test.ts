import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { loadAppsScript } from './helpers/apps-script-env.ts';
import { addWorkshop } from './helpers/workshop.ts';
import { FakeSpreadsheet, createSpreadsheetApp, createSheetsService } from './helpers/fake-spreadsheet.ts';

// P9-M3: expenses paid from savings (ใช้เงินออม) and withdrawals recorded with their expenses (docs/25 25.5).
// Link rows only track where withdrawn money went: they never change home, สรุป or the balances.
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
function links(c: Context) {
  return c.readAll_('savings').filter((row: SavingsRow) => row.kind === 'link' && row.status === 'active')
    .map((row: SavingsRow) => ({ goalId: row.goalId, withdrawId: row.withdrawId, transactionId: row.transactionId, amountSatang: Number(row.amountSatang) }));
}
const usage = (c: Context, transactionId?: string) => ok(c.getSavingsUsage(transactionId ? { transactionId } : {}));
const available = (c: Context, goalId: string, transactionId?: string) => usage(c, transactionId).goals.find((item) => item.id === goalId)!.availableSatang;
const withdrawEntry = (c: Context, id: string) => ok(c.getSavings({ businessId: 'household' })).entries.find((item) => item.id === id)!;

// Home (ทั้งหมด), สรุป (with คงเหลือหลังออม) and the balances, as the screens get them.
function numbers(c: Context) {
  const home = ok(c.getDashboard({ businessId: 'ALL', range: 'month', anchorDate: '2026-12-10' }));
  const summary = ok(c.getProfitLoss({ businessId: 'ALL', month: '2026-12' }));
  const tab = ok(c.getSavings({ businessId: 'ALL' }));
  return plain({ summary: home.summary, balances: home.balances, period: home.periodSavingsSatang, profitLoss: { columns: summary.columns, savings: summary.savings, byPayment: summary.byPayment },
    tab: [tab.totalSatang, tab.cashSatang, tab.totalAssetsSatang] });
}

test('ใช้เงินออม links an expense to the goal\'s withdrawal; what is left stays available', () => {
  const { c } = subject();
  const g = goal(c);
  entry(c, g, 'deposit', 50000);
  const w = entry(c, g, 'withdraw', 30000);
  assert.equal(available(c, g), 30000);
  const id = ok(expense(c, 200, { savingsGoalId: g })).id;
  assert.deepEqual(links(c), [{ goalId: g, withdrawId: w, transactionId: id, amountSatang: 20000 }]);
  assert.equal(available(c, g), 10000);
  const shown = withdrawEntry(c, w);
  assert.equal(shown.usedSatang, 20000);
  assert.deepEqual(plain(shown.expenses), [{ transactionId: id, date: '2026-12-08', categoryName: 'อาหารและเครื่องดื่ม', amountSatang: 20000 }]);
});

test('Q1: withdrawals are used oldest first; the part above them is cash and the passbook never shows more than was withdrawn', () => {
  const { c } = subject();
  const g = goal(c);
  entry(c, g, 'deposit', 50000, '2026-12-01');
  const later = entry(c, g, 'withdraw', 5000, '2026-12-06');
  const older = entry(c, g, 'withdraw', 10000, '2026-12-03');
  const id = ok(expense(c, 200, { savingsGoalId: g })).id;
  assert.deepEqual(links(c), [
    { goalId: g, withdrawId: older, transactionId: id, amountSatang: 10000 },
    { goalId: g, withdrawId: later, transactionId: id, amountSatang: 5000 },
    { goalId: g, withdrawId: '', transactionId: id, amountSatang: 5000 }]);
  assert.equal(available(c, g), 0);
  assert.equal(withdrawEntry(c, older).usedSatang, 10000);
  assert.equal(withdrawEntry(c, later).usedSatang, 5000);
});

test('K7: a goal without withdrawals is kept with the expense, linked to no withdrawal', () => {
  const { c } = subject();
  const g = goal(c);
  const id = ok(expense(c, 120, { savingsGoalId: g })).id;
  assert.deepEqual(links(c), [{ goalId: g, withdrawId: '', transactionId: id, amountSatang: 12000 }]);
  assert.equal(usage(c, id).selectedGoalId, g);
});

test('linking changes none of ทั้งหมด, สรุป, คงเหลือหลังออม or the balances', () => {
  const build = (linked: boolean) => {
    const { c } = subject();
    c.createTransaction({ requestId: requestId(), businessId: 'household', type: 'income', date: '2026-12-01', amount: 1000, categoryId: 'hh_salary', paymentMethod: 'transfer', inputMethod: 'manual' });
    const g = goal(c);
    entry(c, g, 'deposit', 50000, '2026-12-02');
    entry(c, g, 'withdraw', 30000, '2026-12-03');
    const id = ok(expense(c, 200, linked ? { savingsGoalId: g } : {})).id;
    ok(expense(c, 400, linked ? { savingsGoalId: g } : {}));
    ok(c.createSavingsEntry({ kind: 'withdraw', goalId: g, amountSatang: 5000, date: '2026-12-04', requestId: requestId(),
      expenses: linked ? [{ requestId: requestId(), categoryId: 'hh_food', amount: 50, vendor: '' }] : undefined }));
    if (!linked) ok(expense(c, 50, { date: '2026-12-04', vendor: '', paymentMethod: '' }));
    const current = c.readAll_('transactions').find((row: TransactionRow) => row.id === id)!;
    ok(c.updateTransaction(id, { amount: 250, expectedUpdatedAt: current.updatedAt, ...(linked ? { savingsGoalId: g } : {}) }));
    return { c, g };
  };
  const linked = build(true);
  assert.ok(links(linked.c).length > 0);
  assert.deepEqual(numbers(linked.c), numbers(build(false).c));
});

test('deleting the expense drops its links; editing the amount or clearing the goal makes them again', () => {
  const { c } = subject();
  const g = goal(c);
  entry(c, g, 'deposit', 50000);
  const w = entry(c, g, 'withdraw', 30000);
  const id = ok(expense(c, 100, { savingsGoalId: g })).id;
  const row = () => c.readAll_('transactions').find((item: TransactionRow) => item.id === id)!;
  ok(c.updateTransaction(id, { amount: 350, savingsGoalId: g, expectedUpdatedAt: row().updatedAt }));
  assert.deepEqual(links(c), [{ goalId: g, withdrawId: w, transactionId: id, amountSatang: 30000 }, { goalId: g, withdrawId: '', transactionId: id, amountSatang: 5000 }]);
  // While editing, the expense's own links count as available again.
  assert.equal(available(c, g, id), 30000);
  ok(c.updateTransaction(id, { amount: 300, savingsGoalId: '', expectedUpdatedAt: row().updatedAt }));
  assert.deepEqual(links(c), []);
  ok(c.updateTransaction(id, { savingsGoalId: g, expectedUpdatedAt: row().updatedAt }));
  assert.equal(links(c).length, 1);
  // An edit that does not send savingsGoalId keeps the links as they are.
  ok(c.updateTransaction(id, { note: 'x', expectedUpdatedAt: row().updatedAt }));
  assert.equal(links(c).length, 1);
  ok(c.deleteTransaction(id, row().updatedAt));
  assert.deepEqual(links(c), []);
  assert.equal(available(c, g), 30000);
});

test('Q2/Q3: only one business\'s expense, with a goal of the same business; nothing is saved otherwise', () => {
  const { c } = subject();
  const farmGoal = goal(c, 'workshop');
  const g = goal(c);
  const before = c.readAll_('transactions').length;
  assert.equal(failure(expense(c, 100, { savingsGoalId: farmGoal })), 'VALIDATION_ERROR');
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
  assert.deepEqual(links(c), []);
  // A receipt of one business is linked by its transactions.
  const saved = ok(photo([line(1, 'household', 'hh_food', 10000), line(2, 'household', 'hh_household', 5000)], 15000));
  assert.equal(links(c).reduce((sum, item) => sum + item.amountSatang, 0), 15000);
  assert.ok(links(c).every((item) => saved.transactionIds!.indexOf(item.transactionId) >= 0));
});

test('a withdrawal saved with its expenses writes the withdrawal, the expenses and their links together', () => {
  const { c } = subject();
  const g = goal(c);
  entry(c, g, 'deposit', 50000);
  const homeBefore = ok(c.getDashboard({ businessId: 'household', range: 'month', anchorDate: '2026-12-10' })).summary.expense;
  const payload = { kind: 'withdraw' as const, goalId: g, amountSatang: 30000, date: '2026-12-09', note: 'ประกัน', requestId: requestId(),
    expenses: [{ requestId: requestId(), categoryId: 'hh_medical', amount: 120, vendor: 'โรงพยาบาล' }, { requestId: requestId(), categoryId: 'hh_food', amount: 80.5, vendor: '' }] };
  const w = ok(c.createSavingsEntry(payload)).id;
  ok(c.createSavingsEntry(payload)); // the same request again writes nothing more
  const written = c.readAll_('transactions').filter((row: TransactionRow) => row.status === 'active' && row.type === 'expense');
  assert.deepEqual(written.map((row: TransactionRow) => [row.businessId, row.date, Number(row.amount), row.categoryId, row.vendor, row.inputMethod]),
    [['household', '2026-12-09', 120, 'hh_medical', 'โรงพยาบาล', 'manual'], ['household', '2026-12-09', 80.5, 'hh_food', '', 'manual']]);
  assert.deepEqual(links(c).map((item) => [item.withdrawId, item.amountSatang]), [[w, 12000], [w, 8050]]);
  const shown = withdrawEntry(c, w);
  assert.equal(shown.source, 'expense');
  assert.equal(shown.usedSatang, 20050);
  assert.equal(ok(c.getDashboard({ businessId: 'household', range: 'month', anchorDate: '2026-12-10' })).summary.expense, homeBefore + 200.5);
  assert.equal(available(c, g), 9950);
});

test('a withdrawal\'s expenses must not add up to more than it, need valid lines, and are only for withdrawals', () => {
  const { c } = subject();
  const g = goal(c);
  entry(c, g, 'deposit', 50000);
  const count = () => [c.readAll_('transactions').length, c.readAll_('savings').length];
  const before = count();
  const send = (extra: Partial<CreateSavingsEntryPayload>) => c.createSavingsEntry({ kind: 'withdraw', goalId: g, amountSatang: 10000, date: '2026-12-09', requestId: requestId(), ...extra });
  assert.equal(failure(send({ expenses: [{ requestId: requestId(), categoryId: 'hh_food', amount: 60 }, { requestId: requestId(), categoryId: 'hh_food', amount: 40.01 }] })), 'VALIDATION_ERROR');
  assert.equal(failure(send({ expenses: [{ requestId: requestId(), categoryId: 'ws_materials', amount: 10 }] })), 'VALIDATION_ERROR');
  assert.equal(failure(send({ expenses: [{ requestId: requestId(), categoryId: 'hh_food', amount: 0 }] })), 'VALIDATION_ERROR');
  assert.equal(failure(send({ kind: 'deposit', expenses: [{ requestId: requestId(), categoryId: 'hh_food', amount: 10 }] })), 'VALIDATION_ERROR');
  assert.equal(failure(send({ amountSatang: 60000, expenses: [{ requestId: requestId(), categoryId: 'hh_food', amount: 10 }] })), 'INSUFFICIENT_SAVINGS');
  assert.deepEqual(count(), before);
  ok(send({ expenses: [{ requestId: requestId(), categoryId: 'hh_food', amount: 100 }] }));
});

test('members can use savings for their own expenses; getSavingsUsage lists the goals of active businesses', () => {
  const { c, state } = subject();
  const g = goal(c);
  entry(c, g, 'deposit', 50000);
  entry(c, g, 'withdraw', 10000);
  state.email = 'member@example.com';
  const data = usage(c);
  assert.deepEqual(plain(data.goals.map((item) => [item.id, item.businessId, item.name, item.availableSatang])), [[g, 'household', 'เที่ยว', 10000]]);
  assert.equal(data.selectedGoalId, '');
  ok(expense(c, 50, { savingsGoalId: g }));
  assert.equal(available(c, g), 5000);
});

test('an edit that keeps the goal keeps the withdrawals: other fields leave the links alone, the amount only moves within them', () => {
  const { c } = subject();
  const g = goal(c);
  entry(c, g, 'deposit', 80000, '2026-11-30');
  const old = entry(c, g, 'withdraw', 20000, '2026-12-01');
  const w = ok(c.createSavingsEntry({ kind: 'withdraw', goalId: g, amountSatang: 30000, date: '2026-12-05', note: '', requestId: requestId(),
    expenses: [{ requestId: requestId(), categoryId: 'hh_food', amount: 100, vendor: '' }] })).id;
  const id = c.readAll_('transactions').find((row: TransactionRow) => row.status === 'active' && row.type === 'expense')!.id;
  const row = () => c.readAll_('transactions').find((item: TransactionRow) => item.id === id)!;
  const linkIds = () => c.readAll_('savings').filter((item: SavingsRow) => item.kind === 'link' && item.status === 'active').map((item: SavingsRow) => item.id);
  const before = linkIds();
  // Note and date only: the link rows stay exactly as they are (the older withdrawal still has 20000 unused).
  ok(c.updateTransaction(id, { note: 'แก้', date: '2026-12-07', savingsGoalId: g, expectedUpdatedAt: row().updatedAt }));
  assert.deepEqual(linkIds(), before);
  assert.deepEqual(links(c), [{ goalId: g, withdrawId: w, transactionId: id, amountSatang: 10000 }]);
  // Less: the same withdrawal's link gets smaller.
  ok(c.updateTransaction(id, { amount: 60, savingsGoalId: g, expectedUpdatedAt: row().updatedAt }));
  assert.deepEqual(links(c), [{ goalId: g, withdrawId: w, transactionId: id, amountSatang: 6000 }]);
  // More: up to what the same withdrawal has left, the rest is cash; the older withdrawal is not used.
  ok(c.updateTransaction(id, { amount: 350, savingsGoalId: g, expectedUpdatedAt: row().updatedAt }));
  assert.deepEqual(links(c), [{ goalId: g, withdrawId: w, transactionId: id, amountSatang: 30000 }, { goalId: g, withdrawId: '', transactionId: id, amountSatang: 5000 }]);
  assert.equal(withdrawEntry(c, old).usedSatang, 0);
  // Back down: the cash part goes first.
  ok(c.updateTransaction(id, { amount: 250, savingsGoalId: g, expectedUpdatedAt: row().updatedAt }));
  assert.deepEqual(links(c), [{ goalId: g, withdrawId: w, transactionId: id, amountSatang: 25000 }]);
  // Another goal: made again from that goal's withdrawals.
  const g2 = goal(c);
  entry(c, g2, 'deposit', 50000);
  const w2 = entry(c, g2, 'withdraw', 40000);
  ok(c.updateTransaction(id, { savingsGoalId: g2, expectedUpdatedAt: row().updatedAt }));
  assert.deepEqual(links(c), [{ goalId: g2, withdrawId: w2, transactionId: id, amountSatang: 25000 }]);
});
