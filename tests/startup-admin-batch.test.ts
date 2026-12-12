import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { loadAppsScript } from './helpers/apps-script-env.ts';
import { addWorkshop } from './helpers/workshop.ts';
import { FakeSpreadsheet, createSheetsService } from './helpers/fake-spreadsheet.ts';

const src = (name: string) => path.resolve(import.meta.dirname, '..', 'dist', name);
const FILES = ['Config.js', 'SheetRepo.js', 'ApiResponse.js', 'AuthService.js', 'MasterService.js', 'SavingsService.js', 'GeneralSettings.js',
  'AiProviders.js', 'AiProviderAnthropic.js', 'AiProviderGemini.js', 'AiProviderOpenAiCompat.js', 'TransactionService.js', 'DateService.js', 'DashboardService.js'];

// The data lives in a separate spreadsheet (DATA_SPREADSHEET_ID), as in production since P7.
function subject(email = 'owner@example.com') {
  const data = new FakeSpreadsheet();
  data.getId = () => 'data-id';
  const bound = new FakeSpreadsheet();
  const batchIds: string[] = [];
  const ranges: string[][] = [];
  const sheets = createSheetsService(data, ranges);
  let activeEmail = 'owner@example.com';
  const context = loadAppsScript(FILES.map(src), {
    SpreadsheetApp: { getActiveSpreadsheet: () => bound, openById: (id: string) => { assert.equal(id, 'data-id'); return data; } },
    Sheets: { Spreadsheets: { Values: { batchGet(id: string, options: { ranges: string[] }) { batchIds.push(id); return sheets.Spreadsheets.Values.batchGet(id, options); } } } },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (key: string) => (key === 'DATA_SPREADSHEET_ID' ? 'data-id' : null) }) },
    Session: { getActiveUser: () => ({ getEmail: () => activeEmail }) },
    Utilities: { formatDate: (_date: Date, _zone: string, pattern: string) => (pattern === 'yyyy-MM-dd' ? '2026-09-10' : '2026-09-10T12:00:00+07:00') }
  });
  context.initializeSheets_(); addWorkshop(context);
  data.getSheetByName('users')!.values.push(['member@example.com', 'Member', 'member', true, 'now'], ['disabled@example.com', 'Disabled', 'member', false, 'now']);
  context.appendRow_('transactions', { id: 't1', businessId: 'household', type: 'expense', date: '2026-09-10', amount: 120, categoryId: 'hh_food', vendor: 'v', createdAt: '2026-09-10T10:00', status: 'active', requestId: 'r1' });
  activeEmail = email;
  const reads = () => data.getSheets().reduce((sum, sheet) => sum + (sheet.valueReads || 0), 0);
  data.getSheets().forEach((sheet) => { sheet.valueReads = 0; });
  return { context, data, batchIds, ranges, reads };
}

const json = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const startupParams: BootstrapParams = { dashboard: { businessId: 'ALL', range: 'day', anchorDate: '2026-09-10' } };

test('getAdminData reads the data spreadsheet in one batchGet and returns what the sheet-by-sheet read returned', () => {
  const { context, batchIds, ranges, reads } = subject();
  const result = json(context.getAdminData()) as ApiSuccess<AdminData>;
  assert.equal(result.ok, true);
  assert.deepEqual(batchIds, ['data-id']);
  assert.deepEqual(json(ranges), [["'users'!A1:E", "'businesses'!A1:G", "'categories'!A1:H", "'settings'!A1:B", "'savings'!A1:U"]]);
  assert.equal(reads(), 0);
  // The old getAdminData returned the sheets as readAll_ reads them.
  assert.deepEqual(result.data.users, json(context.readAll_('users')));
  assert.deepEqual(result.data.categories, json(context.readAll_('categories')));
  assert.deepEqual(result.data.businesses.map((item) => item.id), context.readAll_('businesses').map((item) => item.id));
  assert.equal(result.data.currencyLocked, true);
  assert.equal(result.data.generalSettings.timezone, 'Asia/Bangkok');
});

for (const email of ['member@example.com', 'disabled@example.com', 'missing@example.com', '']) {
  test(`getAdminData stays owner only: ${email || 'empty'}`, () => {
    assert.deepEqual(json(subject(email).context.getAdminData()), { ok: false, error: { code: 'UNAUTHORIZED', message: 'ไม่มีสิทธิ์เข้าใช้งาน' } });
  });
}

test('getAdminData without a savings sheet reports no opening cash', () => {
  const { context, data, ranges } = subject();
  data.sheets = data.sheets.filter((sheet) => sheet.name !== 'savings');
  const result = context.getAdminData() as ApiSuccess<AdminData>;
  assert.equal(result.ok, true);
  assert.equal(ranges[0].indexOf("'savings'!A1:U"), -1);
  assert.ok(result.data.businesses.every((item) => item.openingCashSatang === 0));
});

test('getBootstrap with the home request returns the first dashboard from the same single batchGet', () => {
  const { context, batchIds, reads } = subject();
  const result = json(context.getBootstrap(startupParams)) as ApiSuccess<Bootstrap>;
  assert.equal(result.ok, true);
  assert.deepEqual(batchIds, ['data-id']);
  assert.equal(reads(), 0);
  assert.deepEqual(result.data.dashboard!.params, { businessId: 'ALL', range: 'day', anchorDate: '2026-09-10' });
  assert.deepEqual(result.data.dashboard!.data, json((context.getDashboard({ businessId: 'ALL', range: 'day', anchorDate: '2026-09-10' }) as ApiSuccess<Dashboard>).data));
  assert.equal(result.data.dashboard!.data.summary.expense, 120);
  // The masters are the same as without the home request.
  const plain = json(context.getBootstrap()) as ApiSuccess<Bootstrap>;
  assert.equal(plain.data.dashboard, undefined);
  delete result.data.dashboard;
  assert.deepEqual(result.data, plain.data);
});

test('getBootstrap with the home request authorizes an active member', () => {
  const result = subject('member@example.com').context.getBootstrap(startupParams) as ApiSuccess<Bootstrap>;
  assert.equal(result.ok, true);
  assert.equal(result.data.user.role, 'member');
  assert.equal(result.data.dashboard!.data.summary.expense, 120);
});

for (const email of ['missing@example.com', 'disabled@example.com', '']) {
  test(`getBootstrap with the home request still rejects ${email || 'an empty identity'} and returns no data`, () => {
    const { context, batchIds } = subject(email);
    assert.deepEqual(json(context.getBootstrap(startupParams)), { ok: false, error: { code: 'UNAUTHORIZED', message: 'ไม่มีสิทธิ์เข้าใช้งาน' } });
    assert.equal(batchIds.length, 1);
  });
}

test('getBootstrap with the home request still asks for setup when there is no users sheet', () => {
  const { context, data } = subject();
  data.sheets = data.sheets.filter((sheet) => sheet.name !== 'users');
  assert.equal((context.getBootstrap(startupParams) as ApiFailure).error.code, 'SETUP_REQUIRED');
});

test('getBootstrap starts without home data when the home sheets cannot be read, so the client falls back to getDashboard', () => {
  const { context, data } = subject();
  data.getSheetByName('receipts')!.values[0] = ['id'];
  const result = context.getBootstrap(startupParams) as ApiSuccess<Bootstrap>;
  assert.equal(result.ok, true);
  assert.equal(result.data.dashboard, undefined);
  assert.equal(result.data.businesses.length, 2);
  assert.equal((context.getDashboard({ businessId: 'ALL', range: 'day', anchorDate: '2026-09-10' }) as ApiFailure).error.code, 'DATA_READ_FAILED');
});

for (const dashboard of [{ businessId: 'no_such', range: 'day', anchorDate: '2026-09-10' }, { businessId: 'ALL', range: 'day', anchorDate: 'bad' }] as DashboardParams[]) {
  test('getBootstrap starts without home data for a home request it cannot serve: ' + JSON.stringify(dashboard), () => {
    const result = subject().context.getBootstrap({ dashboard }) as ApiSuccess<Bootstrap>;
    assert.equal(result.ok, true);
    assert.equal(result.data.dashboard, undefined);
  });
}
