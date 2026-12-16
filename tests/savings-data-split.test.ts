import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { loadAppsScript } from './helpers/apps-script-env.ts';
import { FakeSpreadsheet, createSheetsService } from './helpers/fake-spreadsheet.ts';

// Split layout (docs/21): with DATA_SPREADSHEET_ID set, the passbook edits, the withdrawal made for an expense paid from
// savings and the expense's delete are written to the data spreadsheet only; the bound spreadsheet gets nothing.
const src = (name: string) => path.resolve(import.meta.dirname, '..', 'dist', name);
const FILES = ['Config.js', 'SheetRepo.js', 'ApiResponse.js', 'AuthService.js', 'MasterService.js', 'GeneralSettings.js', 'AiProviders.js',
  'AiProviderAnthropic.js', 'AiProviderGemini.js', 'AiProviderOpenAiCompat.js', 'TransactionService.js', 'DateService.js', 'DashboardService.js',
  'ReceiptCalculation.js', 'ReceiptService.js', 'SavingsService.js'];

const ok = <T>(response: ApiResponse<T>): T => { assert.equal(response.ok, true, JSON.stringify(response)); return (response as ApiSuccess<T>).data; };

test('in the split layout the spend withdrawal, passbook edits and deletes go to the data spreadsheet only', () => {
  const data = new FakeSpreadsheet();
  const bound = new FakeSpreadsheet();
  let uuid = 0;
  let clock = 0;
  const c = loadAppsScript(FILES.map(src), {
    PropertiesService: { getScriptProperties: () => ({ getProperty: (key: string) => key === 'DATA_SPREADSHEET_ID' ? 'data-id' : null }) },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => bound,
      openById: (id: string) => { assert.equal(id, 'data-id'); return data; },
      ProtectionType: { SHEET: 'SHEET', RANGE: 'RANGE' }
    },
    Sheets: createSheetsService(data),
    Session: { getActiveUser: () => ({ getEmail: () => 'owner@example.com' }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    DriveApp: { getFolderById: () => ({}) },
    Utilities: {
      getUuid: () => `00000000-0000-4000-8000-${String(++uuid).padStart(12, '0')}`,
      formatDate: (_date: Date, _zone: string, pattern: string) => pattern === 'yyyy-MM-dd' ? '2026-12-10' : `2026-12-10T10:00:${String(clock++ % 60).padStart(2, '0')}+07:00`,
      newBlob: (bytes: unknown, mime: string, name: string) => ({ bytes, mime, name }), base64Decode: (value: string) => value
    },
    console: { log() {}, error() {}, warn() {} }
  });
  c.initializeSheets_();
  c.updateRow_('settings', 'drive_root_folder_id', { value: 'root' });
  let request = 0;
  const requestId = () => `33333333-3333-4333-8333-${String(++request).padStart(12, '0')}`;
  const shown = (id: string) => ok(c.getSavings({ businessId: 'ALL' })).entries.find((item) => item.id === id)!;

  const goalId = ok(c.createSavingsGoal({ businessId: 'household', name: 'Trip', requestId: requestId() })).id;
  const depositId = ok(c.createSavingsEntry({ kind: 'deposit', goalId, amountSatang: 50000, date: '2026-12-05', note: '', requestId: requestId() })).id;
  ok(c.updateSavingsEntry({ id: depositId, expectedUpdatedAt: shown(depositId).updatedAt, amountSatang: 40000, date: '2026-12-05', note: 'edited' }));
  const expenseId = ok(c.createTransaction({ requestId: requestId(), businessId: 'household', type: 'expense', date: '2026-12-08', amount: 100,
    categoryId: 'hh_food', vendor: 'Shop', note: '', paymentMethod: 'cash', inputMethod: 'manual', savingsGoalId: goalId })).id;
  const spend = c.readAll_('savings').filter((row: SavingsRow) => row.source === 'spend' && row.status === 'active');
  assert.deepEqual(spend.map((row: SavingsRow) => [row.transactionId, Number(row.amountSatang)]), [[expenseId, 10000]]);
  ok(c.deleteSavingsEntry({ id: spend[0].id, expectedUpdatedAt: shown(spend[0].id).updatedAt }));
  const expense = c.readAll_('transactions').find((row: TransactionRow) => row.id === expenseId)!;
  ok(c.deleteTransaction(expenseId, expense.updatedAt));

  assert.equal(bound.getSheets().length, 0);
  assert.equal(ok(c.getSavings({ businessId: 'ALL' })).goals[0].balanceSatang, 40000);
  assert.equal(c.readAll_('transactions').find((row: TransactionRow) => row.id === expenseId)!.status, 'deleted');
});
