import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { loadAppsScript } from './helpers/apps-script-env.ts';
import { FakeSpreadsheet, createSpreadsheetApp, createSheetsService } from './helpers/fake-spreadsheet.ts';

const src = (name: string) => path.resolve(import.meta.dirname, '..', 'dist', name);
const FILES = ['Config.js', 'SheetRepo.js', 'ApiResponse.js', 'AuthService.js', 'MasterService.js', 'GeneralSettings.js', 'AiProviders.js',
  'AiProviderAnthropic.js', 'AiProviderGemini.js', 'AiProviderOpenAiCompat.js', 'TransactionService.js', 'DateService.js', 'DashboardService.js',
  'ReceiptCalculation.js', 'ReceiptService.js', 'SavingsService.js'];

function subject(options: { today?: string; withoutSavingsSheet?: boolean } = {}) {
  const spreadsheet = new FakeSpreadsheet();
  let uuid = 0;
  let clock = 0;
  const state = { email: 'owner@example.com', today: options.today || '2026-12-10' };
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
  if (options.withoutSavingsSheet) spreadsheet.sheets = spreadsheet.sheets.filter((sheet) => sheet.name !== 'savings');
  return { c, spreadsheet, state };
}

const ok = <T>(response: ApiResponse<T>): T => { assert.equal(response.ok, true, JSON.stringify(response)); return (response as ApiSuccess<T>).data; };
const failure = (response: ApiResponse<unknown>) => { assert.equal(response.ok, false); return (response as ApiFailure).error.code; };
let requestNo = 0;
const requestId = () => `11111111-1111-4111-8111-${String(++requestNo).padStart(12, '0')}`;

function createGoal(c: ReturnType<typeof subject>['c'], extra: Partial<CreateSavingsGoalPayload> = {}) {
  return ok(c.createSavingsGoal({ businessId: 'household', name: 'เที่ยว', requestId: requestId(), ...extra })).id;
}
function entry(c: ReturnType<typeof subject>['c'], goalId: string, kind: 'deposit' | 'withdraw', amountSatang: number, date = '2026-12-10') {
  return c.createSavingsEntry({ kind, goalId, amountSatang, date, note: '', requestId: requestId() });
}
const savings = (c: ReturnType<typeof subject>['c'], businessId = 'household') => ok(c.getSavings({ businessId }));

test('setup and ensureSchema_ make the savings sheet without touching the existing sheets', () => {
  const { c, spreadsheet } = subject({ withoutSavingsSheet: true });
  c.appendRow_('transactions', { id: 't1', businessId: 'household', type: 'income', date: '2026-12-01', amount: 100, categoryId: 'hh_salary', status: 'active' });
  const before = JSON.stringify(spreadsheet.sheets.map((sheet) => [sheet.name, sheet.values]));
  c.ensureSchema_();
  const sheet = spreadsheet.getSheetByName('savings')!;
  assert.equal(sheet.values.length, 1);
  assert.deepEqual(sheet.values[0].slice(0, 6), ['id', 'business_id', 'kind', 'goal_id', 'date', 'amount_satang']);
  assert.ok(sheet.values[0].includes('target_amount_satang') && sheet.values[0].includes('status'));
  assert.equal(JSON.stringify(spreadsheet.sheets.filter((item) => item.name !== 'savings').map((item) => [item.name, item.values])), before);
  // A spreadsheet that already has every other sheet is still treated as set up.
  c.initializeSheets_();
  assert.equal(spreadsheet.sheets.filter((item) => item.name === 'savings').length, 1);
});

test('without the savings sheet the current screens and getSavings still work', () => {
  const { c } = subject({ withoutSavingsSheet: true });
  c.appendRow_('transactions', { id: 't1', businessId: 'household', type: 'income', date: '2026-12-01', amount: 100, categoryId: 'hh_salary', status: 'active', commitState: 'committed', createdAt: 'x' });
  assert.equal(ok(c.getDashboard({ businessId: 'ALL', range: 'month', anchorDate: '2026-12-10' })).summary.income, 100);
  assert.equal(ok(c.listTransactions({ businessId: 'ALL', from: '2026-12-01', to: '2026-12-31', type: '', categoryId: '', limit: 50, offset: 0 })).summary.income, 100);
  ok(c.getProfitLoss({ businessId: 'ALL', month: '2026-12' }));
  const data = savings(c);
  assert.equal(data.schemaReady, false);
  assert.deepEqual(JSON.parse(JSON.stringify(data.goals)), []);
  assert.equal(failure(c.createSavingsGoal({ businessId: 'household', name: 'x', requestId: requestId() })), 'SCHEMA_UPDATE_REQUIRED');
});

test('only the owner creates goals; members are refused', () => {
  const { c, state } = subject();
  const id = createGoal(c, { targetAmountSatang: 1000000, dueDate: '2027-05-31' });
  const goal = savings(c).goals[0];
  assert.equal(goal.id, id);
  assert.equal(goal.name, 'เที่ยว');
  assert.equal(goal.targetAmountSatang, 1000000);
  assert.equal(goal.balanceSatang, 0);
  state.email = 'member@example.com';
  assert.equal(failure(c.createSavingsGoal({ businessId: 'household', name: 'x', requestId: requestId() })), 'UNAUTHORIZED');
  assert.equal(savings(c).canManageGoals, false);
  assert.equal(savings(c).goals.length, 1);
});

test('goal input is validated and a repeated request makes one goal', () => {
  const { c } = subject();
  assert.equal(failure(c.createSavingsGoal({ businessId: 'household', name: '  ', requestId: requestId() })), 'VALIDATION_ERROR');
  assert.equal(failure(c.createSavingsGoal({ businessId: 'nope', name: 'x', requestId: requestId() })), 'VALIDATION_ERROR');
  assert.equal(failure(c.createSavingsGoal({ businessId: 'household', name: 'x', targetAmountSatang: 10.5, requestId: requestId() })), 'VALIDATION_ERROR');
  assert.equal(failure(c.createSavingsGoal({ businessId: 'household', name: 'x', dueDate: '2026-02-30', requestId: requestId() })), 'VALIDATION_ERROR');
  const payload = { businessId: 'household', name: 'บ้าน', requestId: requestId() };
  assert.equal(ok(c.createSavingsGoal(payload)).id, ok(c.createSavingsGoal(payload)).id);
  assert.equal(savings(c).goals.length, 1);
});

test('members deposit and withdraw; the passbook keeps a running balance', () => {
  const { c, state } = subject();
  const goalId = createGoal(c);
  state.email = 'member@example.com';
  ok(entry(c, goalId, 'deposit', 50000, '2026-12-01'));
  ok(entry(c, goalId, 'deposit', 25050, '2026-12-03'));
  ok(entry(c, goalId, 'withdraw', 10000, '2026-12-05'));
  const data = savings(c);
  assert.equal(data.goals[0].balanceSatang, 65050);
  assert.equal(data.totalSatang, 65050);
  // Newest first, each with the balance after it.
  assert.deepEqual(data.entries.map((item) => [item.kind, item.amountSatang, item.balanceAfterSatang]), [['withdraw', 10000, 65050], ['deposit', 25050, 75050], ['deposit', 50000, 50000]]);
  assert.equal(data.entries[0].createdBy, 'member@example.com');
});

test('a withdrawal over the balance is refused and nothing is written', () => {
  const { c, spreadsheet } = subject();
  const goalId = createGoal(c);
  ok(entry(c, goalId, 'deposit', 10000));
  const rows = spreadsheet.getSheetByName('savings')!.values.length;
  const response = entry(c, goalId, 'withdraw', 10001);
  assert.equal(failure(response), 'INSUFFICIENT_SAVINGS');
  assert.equal((response as ApiFailure).error.message, 'ยอดเงินออมไม่พอ');
  assert.equal(spreadsheet.getSheetByName('savings')!.values.length, rows);
  ok(entry(c, goalId, 'withdraw', 10000));
  assert.equal(savings(c).goals[0].balanceSatang, 0);
});

test('a back-dated withdrawal may not make the passbook negative on an earlier date', () => {
  const { c } = subject();
  const goalId = createGoal(c);
  ok(entry(c, goalId, 'deposit', 100000, '2026-12-08'));
  assert.equal(failure(entry(c, goalId, 'withdraw', 50000, '2026-12-05')), 'INSUFFICIENT_SAVINGS');
  ok(entry(c, goalId, 'withdraw', 50000, '2026-12-08'));
  ok(entry(c, goalId, 'withdraw', 50000, '2026-12-09'));
  assert.equal(savings(c).goals[0].balanceSatang, 0);
});

test('entry input is validated and a repeated request is written once', () => {
  const { c } = subject();
  const goalId = createGoal(c);
  assert.equal(failure(entry(c, goalId, 'deposit', 0)), 'VALIDATION_ERROR');
  assert.equal(failure(entry(c, goalId, 'deposit', 1.5)), 'VALIDATION_ERROR');
  assert.equal(failure(entry(c, goalId, 'deposit', 100, '2026-12-12')), 'VALIDATION_ERROR');
  assert.equal(failure(entry(c, 'missing', 'deposit', 100)), 'NOT_FOUND');
  assert.equal(failure(c.createSavingsEntry({ kind: 'link' as 'deposit', goalId, amountSatang: 100, date: '2026-12-10', note: '', requestId: requestId() })), 'VALIDATION_ERROR');
  const payload = { kind: 'deposit' as const, goalId, amountSatang: 100, date: '2026-12-10', note: 'โบนัส', requestId: requestId() };
  ok(c.createSavingsEntry(payload)); ok(c.createSavingsEntry(payload));
  assert.equal(savings(c).goals[0].balanceSatang, 100);
  assert.equal(savings(c).entries[0].note, 'โบนัส');
});

test('deleting a goal with a balance returns it to cash in the passbook, then hides the goal', () => {
  const { c, state } = subject();
  const goalId = createGoal(c);
  ok(entry(c, goalId, 'deposit', 30000));
  const goal = savings(c).goals[0];
  state.email = 'member@example.com';
  assert.equal(failure(c.deleteSavingsGoal({ id: goalId, expectedUpdatedAt: goal.updatedAt })), 'UNAUTHORIZED');
  state.email = 'owner@example.com';
  assert.equal(failure(c.deleteSavingsGoal({ id: goalId, expectedUpdatedAt: 'old' })), 'CONFLICT');
  ok(c.deleteSavingsGoal({ id: goalId, expectedUpdatedAt: goal.updatedAt }));
  const rows = c.readAll_('savings');
  const close = rows.find((row) => row.source === 'goal_close')!;
  assert.equal(close.kind, 'withdraw');
  assert.equal(close.goalId, goalId);
  assert.equal(close.amountSatang, 30000);
  assert.equal(close.note, 'ปิดเป้าหมาย');
  assert.equal(close.date, '2026-12-10');
  assert.equal(rows.find((row) => row.id === goalId)!.status, 'deleted');
  const data = savings(c);
  assert.equal(data.goals.length, 0);
  assert.equal(data.totalSatang, 0);
  assert.equal(failure(entry(c, goalId, 'deposit', 100)), 'NOT_FOUND');
});

test('deleting an empty goal writes no passbook row', () => {
  const { c } = subject();
  const goalId = createGoal(c);
  ok(c.deleteSavingsGoal({ id: goalId, expectedUpdatedAt: savings(c).goals[0].updatedAt }));
  assert.equal(c.readAll_('savings').filter((row) => row.kind === 'withdraw').length, 0);
});

test('a goal with a due date shows the months left (this month counts) and the monthly amount needed', () => {
  const { c } = subject({ today: '2026-12-10' });
  const goalId = createGoal(c, { targetAmountSatang: 1000000, dueDate: '2027-02-15' });
  ok(entry(c, goalId, 'deposit', 100001));
  const goal = savings(c).goals[0];
  assert.equal(goal.monthsLeft, 3);
  assert.equal(goal.monthlyNeededSatang, 300000); // ceil(899999 / 3)
  assert.equal(goal.overdue, false);
  const late = subject({ today: '2027-03-01' });
  createGoal(late.c, { targetAmountSatang: 1000, dueDate: '2027-02-28' });
  assert.equal(savings(late.c).goals[0].overdue, true);
  assert.equal(savings(late.c).goals[0].monthlyNeededSatang, null);
});

test('ALL lists the goals of every business; goals are ordered by sort order', () => {
  const { c } = subject();
  c.appendRow_('businesses', { id: 'shop', nameTh: 'ร้าน', nameEn: 'Shop', active: true, sortOrder: 2 });
  const first = createGoal(c);
  const second = createGoal(c, { name: 'รถ' });
  const shop = createGoal(c, { businessId: 'shop', name: 'สต็อก' });
  assert.deepEqual(savings(c).goals.map((goal) => goal.id), [first, second]);
  assert.deepEqual(savings(c, 'ALL').goals.map((goal) => goal.id), [first, second, shop]);
});
