const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { loadAppsScript } = require('./helpers/apps-script-env');
const { FakeSpreadsheet, createSpreadsheetApp } = require('./helpers/fake-spreadsheet');
const src = (name) => path.resolve(__dirname, '..', 'src', name);

function subject() {
  const spreadsheet = new FakeSpreadsheet();
  const lock = { waited: 0, released: 0, waitLock(ms) { this.waited = ms; }, releaseLock() { this.released += 1; } };
  let uuid = 0;
  const context = loadAppsScript(['Config.gs', 'SheetRepo.gs', 'ApiResponse.gs', 'AuthService.gs', 'MasterService.gs', 'GeneralSettings.gs', 'AiProviders.gs', 'AiProviderAnthropic.gs', 'AiProviderGemini.gs', 'AiProviderOpenAiCompat.gs', 'TransactionService.gs'].map(src), {
    SpreadsheetApp: createSpreadsheetApp(spreadsheet),
    Session: { getActiveUser: () => ({ getEmail: () => 'owner@example.com' }) },
    LockService: { getScriptLock: () => lock },
    Utilities: {
      getUuid: () => `uuid-${++uuid}`,
      formatDate: (_date, _timezone, format) => format === 'yyyy-MM-dd' ? '2026-09-10' : '2026-09-10T12:00:00+07:00'
    }
  });
  context.initializeSheets_();
  return { context, spreadsheet, lock };
}

const valid = { requestId: '123e4567-e89b-42d3-a456-426614174000', businessId: 'household', type: 'expense', date: '2026-09-10', amount: 125.5, categoryId: 'hh_food', vendor: 'ร้าน', paymentMethod: 'cash', inputMethod: 'manual' };

test('decimal amounts accept exact satang without binary floating point rejection', () => {
  for (const amount of [0.29, 0.57, 1.13, 100.01]) {
    const { context } = subject();
    assert.equal(context.createTransaction({ ...valid, amount }).ok, true, String(amount));
    assert.equal(context.readAll_('transactions')[0].amount, amount);
  }
  for (const amount of [0.001, 1.234, '1e2', Infinity]) {
    assert.equal(subject().context.createTransaction({ ...valid, amount }).ok, false);
  }
});

test('createTransaction writes audit fields once for duplicate requestId', () => {
  const { context, spreadsheet, lock } = subject();
  assert.equal(typeof context.createTransaction, 'function');
  const first = context.createTransaction(valid);
  const second = context.createTransaction(valid);
  assert.deepEqual(JSON.parse(JSON.stringify(first)), { ok: true, data: { id: 'uuid-1' } });
  assert.deepEqual(JSON.parse(JSON.stringify(second)), { ok: true, data: { id: 'uuid-1' } });
  const rows = context.readAll_('transactions');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].createdBy, 'owner@example.com');
  assert.equal(rows[0].status, 'active');
  assert.equal(rows[0].requestId, valid.requestId);
  assert.equal(lock.waited, 30000);
  assert.equal(lock.released, 2);
  assert.equal(spreadsheet.getSheetByName('transactions').values.length, 2);
});

for (const [patch, message] of [
  [{ amount: 0 }, 'จำนวนเงินไม่ถูกต้อง'],
  [{ date: '2026-02-30' }, 'วันที่ไม่ถูกต้อง'],
  [{ businessId: 'ALL' }, 'ไม่พบธุรกิจนี้'],
  [{ categoryId: 'ws_materials' }, 'หมวดหมู่ไม่ถูกต้อง'],
  [{ requestId: 'bad' }, 'คำขอบันทึกไม่ถูกต้อง']
]) {
  test(`createTransaction rejects invalid input: ${message}`, () => {
    const result = subject().context.createTransaction({ ...valid, ...patch });
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'VALIDATION_ERROR');
    assert.equal(result.error.message, message);
  });
}

test('createTransaction stores vendor and note such as 7-11, 1/2, 3-4 and 0012 as text and lists them back unchanged', () => {
  for (const text of ['7-11', '1/2', '3-4', '0012']) {
    const { context } = subject();
    assert.equal(context.createTransaction({ ...valid, vendor: text, note: text }).ok, true, text);
    const stored = context.SpreadsheetApp.getActiveSpreadsheet().getSheetByName('transactions').values[1];
    const headers = context.SpreadsheetApp.getActiveSpreadsheet().getSheetByName('transactions').values[0];
    assert.strictEqual(stored[headers.indexOf('vendor')], text);
    assert.strictEqual(stored[headers.indexOf('note')], text);
    assert.strictEqual(stored[headers.indexOf('amount')], 125.5);
    assert.strictEqual(stored[headers.indexOf('date')], '2026-09-10');
  }
});
