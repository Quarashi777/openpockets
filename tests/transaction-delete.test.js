const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { loadAppsScript } = require('./helpers/apps-script-env');
const { FakeSpreadsheet, createSpreadsheetApp, createSheetsService } = require('./helpers/fake-spreadsheet');
const src = (name) => path.resolve(__dirname, '..', 'src', name);

function subject() {
  const spreadsheet = new FakeSpreadsheet(); let email = 'owner@example.com'; let clock = 0;
  const context = loadAppsScript(['Config.gs', 'SheetRepo.gs', 'ApiResponse.gs', 'AuthService.gs', 'MasterService.gs', 'GeneralSettings.gs', 'AiProviders.gs', 'AiProviderAnthropic.gs', 'AiProviderGemini.gs', 'AiProviderOpenAiCompat.gs', 'TransactionService.gs'].map(src), {
    SpreadsheetApp: createSpreadsheetApp(spreadsheet), Session: { getActiveUser: () => ({ getEmail: () => email }) }, Sheets: createSheetsService(spreadsheet),
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    Utilities: { getUuid: () => `id-${clock}`, formatDate: (_d, _z, f) => f === 'yyyy-MM-dd' ? '2026-09-10' : `time-${++clock}` }
  });
  context.initializeSheets_();
  spreadsheet.getSheetByName('users').values.push(['member@example.com', 'Member', 'member', true, 'now']);
  email = 'member@example.com';
  const id = context.createTransaction({ requestId: '123e4567-e89b-42d3-a456-426614174003', businessId: 'household', type: 'expense', date: '2026-09-10', amount: 100, categoryId: 'hh_food', inputMethod: 'manual' }).data.id;
  return { context, spreadsheet, id, setEmail: (value) => { email = value; } };
}

test('deleteTransaction leaves the row but excludes it from lists', () => {
  const { context, spreadsheet, id } = subject();
  context.appendRow_('receipt_items', { id: 'item-1', transactionId: id, lineNo: 1, name: 'สินค้า', categoryId: 'hh_food', finalAmountSatang: 10000, allocatedAdjustmentSatang: 0, allocatedAmountSatang: 10000, status: 'active', updatedAt: 'before' });
  assert.equal(typeof context.deleteTransaction, 'function');
  const beforeCount = spreadsheet.getSheetByName('transactions').values.length;
  const result = context.deleteTransaction(id, context.findById_('transactions', id).updatedAt);
  assert.equal(result.ok, true);
  assert.equal(spreadsheet.getSheetByName('transactions').values.length, beforeCount);
  assert.equal(context.findById_('transactions', id).status, 'deleted');
  assert.equal(context.findById_('receipt_items', 'item-1').status, 'deleted');
  assert.equal(context.listTransactions({ businessId: 'ALL', from: '2026-09-01', to: '2026-09-30' }).data.total, 0);
});

test('deleteTransaction rejects stale, repeated and unauthorized deletion', () => {
  const first = subject();
  assert.equal(first.context.deleteTransaction(first.id, 'old').error.code, 'CONFLICT');
  const current = first.context.findById_('transactions', first.id);
  assert.equal(first.context.deleteTransaction(first.id, current.updatedAt).ok, true);
  assert.equal(first.context.deleteTransaction(first.id, current.updatedAt).error.code, 'NOT_FOUND');
  const second = subject(); second.setEmail('owner@example.com');
  assert.equal(second.context.deleteTransaction(second.id, second.context.findById_('transactions', second.id).updatedAt).ok, true);
});
