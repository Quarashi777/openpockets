import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { loadAppsScript } from './helpers/apps-script-env.ts';
import { addWorkshop } from './helpers/workshop.ts';
import { FakeSpreadsheet, createSpreadsheetApp } from './helpers/fake-spreadsheet.ts';
const src = (name: string) => path.resolve(import.meta.dirname, '..', 'dist', name);

function subject(today: string) {
  const spreadsheet = new FakeSpreadsheet();
  const lock = { waitLock() {}, releaseLock() {} };
  let uuid = 0;
  const context = loadAppsScript(['Config.js', 'SheetRepo.js', 'ApiResponse.js', 'AuthService.js', 'MasterService.js', 'SavingsService.js', 'GeneralSettings.js', 'AiProviders.js', 'AiProviderAnthropic.js', 'AiProviderGemini.js', 'AiProviderOpenAiCompat.js', 'TransactionService.js'].map(src), {
    SpreadsheetApp: createSpreadsheetApp(spreadsheet),
    Session: { getActiveUser: () => ({ getEmail: (): string => 'owner@example.com' }) },
    LockService: { getScriptLock: () => lock },
    Utilities: {
      getUuid: () => `uuid-${++uuid}`,
      formatDate: (_date: Date, _timezone: string, format: string) => format === 'yyyy-MM-dd' ? today : today + 'T12:00:00+07:00'
    }
  });
  context.initializeSheets_(); addWorkshop(context);
  return context;
}
type Context = ReturnType<typeof subject>;

const base: TransactionPayload = { requestId: '123e4567-e89b-42d3-a456-426614174000', businessId: 'household', type: 'expense', date: '2026-10-25', amount: 3000, categoryId: 'hh_food', vendor: 'เสื้อ', paymentMethod: 'card', inputMethod: 'manual' };
const rows = (context: Context) => context.readAll_('transactions').filter((row) => row.status === 'active').map((row) => [row.date, row.amount, row.note, row.vendor, row.categoryId, row.paymentMethod, row.commitState] as const);

test('3,000 over 3 months creates the three monthly rows from the example', () => {
  const context = subject('2026-10-25');
  assert.equal(context.createTransaction({ ...base, installmentMonths: 3 }).ok, true);
  assert.deepEqual(rows(context), [
    ['2026-10-25', 1000, '01/03 ผ่อนจ่าย3เดือน 1,000/3,000', 'เสื้อ', 'hh_food', 'card', 'committed'],
    ['2026-11-25', 1000, '02/03 ผ่อนจ่าย3เดือน 2,000/3,000', 'เสื้อ', 'hh_food', 'card', 'committed'],
    ['2026-12-25', 1000, '03/03 ผ่อนจ่าย3เดือน 3,000/3,000', 'เสื้อ', 'hh_food', 'card', 'committed']
  ]);
});

test('the 31st falls back to the last day of a shorter month and the user note follows the generated one', () => {
  const context = subject('2026-01-31');
  assert.equal(context.createTransaction({ ...base, date: '2026-01-31', amount: 500, note: 'ร้านเดิม', installmentMonths: 2 }).ok, true);
  assert.deepEqual(rows(context).map((row) => [row[0], row[2]]), [
    ['2026-01-31', '01/02 ผ่อนจ่าย2เดือน 250/500 ร้านเดิม'],
    ['2026-02-28', '02/02 ผ่อนจ่าย2เดือน 500/500 ร้านเดิม']
  ]);
});

test('10,000 over 3 months puts the remainder on the last row and adds up exactly', () => {
  const context = subject('2026-10-25');
  assert.equal(context.createTransaction({ ...base, amount: 10000, installmentMonths: 3 }).ok, true);
  const result = rows(context);
  assert.deepEqual(result.map((row) => row[1]), [3333.33, 3333.33, 3333.34]);
  assert.equal(result.reduce((sum, row) => sum + Math.round(row[1] * 100), 0), 1000000);
  assert.equal(result[2][2], '03/03 ผ่อนจ่าย3เดือน 10,000/10,000');
  assert.equal(result[0][2], '01/03 ผ่อนจ่าย3เดือน 3,333.33/10,000');
});

test('a repeated request does not create the installments twice', () => {
  const context = subject('2026-10-25');
  context.createTransaction({ ...base, installmentMonths: 3 });
  assert.equal(context.createTransaction({ ...base, installmentMonths: 3 }).ok, true);
  assert.equal(rows(context).length, 3);
});

test('without installments a card expense is saved as one row as before', () => {
  const context = subject('2026-10-25');
  assert.equal(context.createTransaction({ ...base, note: 'x' }).ok, true);
  assert.deepEqual(rows(context), [['2026-10-25', 3000, 'x', 'เสื้อ', 'hh_food', 'card', 'committed']]);
});

// Some patches are deliberately not valid TransactionPayload values (installmentMonths '3').
for (const patch of [{ installmentMonths: 1 }, { installmentMonths: 37 }, { installmentMonths: 2.5 }, { installmentMonths: '3' }, { installmentMonths: 3, paymentMethod: 'cash' }] as Partial<Record<keyof TransactionPayload, unknown>>[]) {
  test(`invalid installments are rejected: ${JSON.stringify(patch)}`, () => {
    const context = subject('2026-10-25');
    const result = context.createTransaction({ ...base, ...patch } as TransactionPayload);
    assert.equal(result.ok, false);
    assert.equal(result.error.message, 'จำนวนเดือนผ่อนชำระไม่ถูกต้อง');
    assert.equal(rows(context).length, 0);
  });
}

test('editing a transaction with installments keeps it as the first row and adds the rest', () => {
  const context = subject('2026-10-25');
  const created = context.createTransaction(base);
  const current = context.findById_('transactions', (created as ApiSuccess<SavedTransaction>).data.id);
  assert.equal(context.updateTransaction((created as ApiSuccess<SavedTransaction>).data.id, { installmentMonths: 3, expectedUpdatedAt: current!.updatedAt }).ok, true);
  assert.deepEqual(rows(context).map((row) => [row[0], row[1]]), [['2026-10-25', 1000], ['2026-11-25', 1000], ['2026-12-25', 1000]]);
});

test('an installment row cannot be split again on the server', () => {
  const context = subject('2026-10-25');
  context.createTransaction({ ...base, installmentMonths: 3 });
  const copy = context.readAll_('transactions')[1];
  assert.equal(copy.installmentMonths, 3);
  const result = context.updateTransaction(copy.id, { installmentMonths: 2, expectedUpdatedAt: copy.updatedAt });
  assert.equal(result.ok, false);
  assert.equal(result.error.message, 'รายการนี้แบ่งผ่อนชำระแล้ว');
  assert.equal(rows(context).length, 3);
  assert.equal(context.updateTransaction(copy.id, { vendor: 'ใหม่', expectedUpdatedAt: copy.updatedAt }).ok, true);
  assert.equal(context.findById_('transactions', copy.id)!.amount, 1000);
});

test('a future installment row can be edited while its date is kept, but not moved to another future date', () => {
  const context = subject('2026-10-25');
  context.createTransaction({ ...base, installmentMonths: 3 });
  const copy = context.readAll_('transactions')[2];
  assert.equal((context.updateTransaction(copy.id, { date: '2026-12-26', expectedUpdatedAt: copy.updatedAt }) as ApiFailure).error.message, 'วันที่ไม่ถูกต้อง');
  assert.equal(context.updateTransaction(copy.id, { date: copy.date, amount: 999, expectedUpdatedAt: copy.updatedAt }).ok, true);
  assert.equal(context.findById_('transactions', copy.id)!.amount, 999);
});

test('runEnsureSchema adds the installment column for the owner only', () => {
  const context = subject('2026-10-25');
  const sheet = context.SpreadsheetApp.getActiveSpreadsheet().getSheetByName('transactions');
  sheet!.values = sheet!.values.map((row) => row.slice(0, -1));
  assert.equal(sheet!.values[0].includes('installment_months'), false);
  context.appendRow_('users', { email: 'member@example.com', displayName: 'Member', role: 'member', active: true });
  context.Session.getActiveUser = () => ({ getEmail: () => 'member@example.com' });
  assert.equal((context.runEnsureSchema() as ApiFailure).error.code, 'UNAUTHORIZED');
  assert.equal(sheet!.values[0].includes('installment_months'), false);
  context.Session.getActiveUser = () => ({ getEmail: () => 'owner@example.com' });
  assert.equal(context.runEnsureSchema().ok, true);
  assert.equal(sheet!.values[0].at(-1), 'installment_months');
});

// Makes the nth matching write throw once, like a sheet write error in the middle of a split.
type Methods = Record<string, (...args: unknown[]) => unknown>;
function failOnce(context: Context, name: 'appendRow_' | 'updateRow_', matches: (...args: unknown[]) => boolean, nth: number) {
  // Cast: a test double that implements only what this test calls.
  const original = (context as unknown as Methods)[name];
  let seen = 0;
  // Cast: a test double that implements only what this test calls.
  (context as unknown as Methods)[name] = function (this: unknown, ...args: unknown[]) {
    if (matches(...args) && ++seen === nth) throw new Error('write failed');
    return original.apply(this, args);
  };
}
// Listed rows are the active and committed ones.
const visibleRows = (context: Context) => context.readAll_('transactions').filter((row) => row.status === 'active' && row.commitState === 'committed');

for (const [label, inject] of [
  ['the second copy', (context) => failOnce(context, 'appendRow_', (sheet, row) => sheet === 'transactions' && (row as RowPatch<TransactionRow>).installmentMonths === 3, 2)],
  ['the first row update', (context) => failOnce(context, 'updateRow_', (sheet, _id, patch) => sheet === 'transactions' && (patch as RowPatch<TransactionRow>).installmentMonths === 3, 1)]
] as [string, (context: Context) => void][]) {
  test(`a manual split failing at ${label} leaves nothing listed and a retry saves the three rows once`, () => {
    const context = subject('2026-10-25');
    inject(context);
    const failed = context.createTransaction({ ...base, installmentMonths: 3 });
    assert.equal(failed.ok, false);
    assert.deepEqual(visibleRows(context), []);
    assert.equal(context.createTransaction({ ...base, installmentMonths: 3 }).ok, true);
    assert.equal(context.createTransaction({ ...base, installmentMonths: 3 }).ok, true);
    assert.deepEqual(visibleRows(context).map((row) => [row.date, row.amount, row.note, row.installmentMonths]).sort(), [
      ['2026-10-25', 1000, '01/03 ผ่อนจ่าย3เดือน 1,000/3,000', 3],
      ['2026-11-25', 1000, '02/03 ผ่อนจ่าย3เดือน 2,000/3,000', 3],
      ['2026-12-25', 1000, '03/03 ผ่อนจ่าย3เดือน 3,000/3,000', 3]
    ]);
    assert.equal(rows(context).filter((row) => row[6] === 'committed').length, 3);
  });
}

test('a row that cannot be read back before splitting is a reload conflict, not a crash (#86)', () => {
  const context = subject('2026-10-25');
  assert.throws(() => context.splitIntoInstallments_(['no-such-row'], 3, ''),
    (error: AppError) => error.code === 'CONFLICT' && error.message === 'ข้อมูลมีการเปลี่ยนแปลง กรุณาโหลดใหม่');
  assert.deepEqual(rows(context), []);
  // After a readable row was already split, the existing cleanup removes its copies and leaves the row as it was.
  const saved = context.createTransaction(base) as ApiSuccess<SavedTransaction>;
  const before = rows(context);
  assert.throws(() => context.splitIntoInstallments_([saved.data.id, 'no-such-row'], 3, ''), (error: AppError) => error.code === 'CONFLICT');
  assert.deepEqual(rows(context), before);
});
