import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { loadAppsScript } from './helpers/apps-script-env.ts';
import { FakeSpreadsheet, createSheetsService, createSpreadsheetApp } from './helpers/fake-spreadsheet.ts';

const dist = (name: string) => path.resolve(import.meta.dirname, '..', 'dist', name);

function subject() {
  const spreadsheet = new FakeSpreadsheet();
  const logs: string[] = [];
  let email = 'owner@example.com';
  const context = loadAppsScript(['Config.js', 'SheetRepo.js', 'ApiResponse.js', 'AuthService.js', 'MasterService.js', 'GeneralSettings.js', 'AiProviders.js', 'AiProviderAnthropic.js', 'AiProviderGemini.js', 'AiProviderOpenAiCompat.js', 'DateService.js', 'ReceiptCalculation.js', 'TransactionService.js', 'DashboardService.js'].map(dist), {
    SpreadsheetApp: createSpreadsheetApp(spreadsheet), Sheets: createSheetsService(spreadsheet), Date, Session: { getActiveUser: () => ({ getEmail: () => email }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    Utilities: { getUuid: () => 'uuid', formatDate: () => '2026-09-10T12:00:00+07:00' },
    console: { log: (text: string) => logs.push(String(text)), warn() {}, error: (text: unknown) => logs.push('error ' + String(text)) }
  });
  const snapshot = () => JSON.stringify(spreadsheet.sheets.map((sheet) => [sheet.name, sheet.values]));
  return { context, spreadsheet, logs, snapshot, as: (next: string) => { email = next; } };
}

test('setupOpenPockets is listed in the editor (no trailing _) and the first run makes the sheets with the runner as owner', () => {
  const s = subject();
  assert.equal(typeof s.context.setupOpenPockets, 'function');
  assert.equal(s.context.setupOpenPockets().ok, true);
  assert.deepEqual(s.spreadsheet.sheets.map((sheet) => sheet.name), ['transactions', 'businesses', 'categories', 'users', 'settings', 'receipt_items', 'receipts']);
  assert.deepEqual(s.spreadsheet.getSheetByName('users')!.values.slice(1).map((row) => row.slice(0, 4)), [['owner@example.com', 'owner@example.com', 'owner', true]]);
  assert.match(s.logs.join(' '), /"ok":true/);
});

test('a second run by the owner changes nothing', () => {
  const s = subject();
  s.context.setupOpenPockets();
  const first = s.snapshot();
  assert.equal(s.context.setupOpenPockets().ok, true);
  assert.equal(s.snapshot(), first);
});

test('once an active owner exists, a member or a stranger cannot run it', () => {
  const s = subject();
  s.context.setupOpenPockets();
  s.context.appendRow_('users', { email: 'member@example.com', displayName: 'Member', role: 'member', active: true });
  s.spreadsheet.sheets.splice(s.spreadsheet.sheets.findIndex((sheet) => sheet.name === 'receipts'), 1);
  const before = s.snapshot();
  for (const email of ['member@example.com', 'stranger@example.com']) {
    s.as(email);
    const result = s.context.setupOpenPockets() as ApiFailure;
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'UNAUTHORIZED');
    assert.equal(s.snapshot(), before);
  }
  s.as('owner@example.com');
  assert.equal(s.context.setupOpenPockets().ok, true);
  assert.ok(s.spreadsheet.getSheetByName('receipts'));
});

test('an empty users sheet takes the runner as the first owner', () => {
  const s = subject();
  s.context.setupOpenPockets();
  const users = s.spreadsheet.getSheetByName('users')!;
  users.values.splice(1);
  s.as('first@example.com');
  assert.equal(s.context.setupOpenPockets().ok, true);
  assert.deepEqual(users.values.slice(1).map((row) => row.slice(0, 4)), [['first@example.com', 'first@example.com', 'owner', true]]);
});

test('a users sheet with rows but no active owner lets nobody run it', () => {
  const s = subject();
  s.context.setupOpenPockets();
  s.context.appendRow_('users', { email: 'member@example.com', displayName: 'Member', role: 'member', active: true });
  const users = s.spreadsheet.getSheetByName('users')!;
  users.values[1][3] = false;
  s.spreadsheet.sheets.splice(s.spreadsheet.sheets.findIndex((sheet) => sheet.name === 'receipts'), 1);
  const before = s.snapshot();
  for (const email of ['owner@example.com', 'member@example.com', 'stranger@example.com']) {
    s.as(email);
    assert.equal((s.context.setupOpenPockets() as ApiFailure).error.code, 'UNAUTHORIZED');
    assert.equal(s.snapshot(), before);
  }
});

test('a new spreadsheet with only its default Sheet1: the first run makes the sheets and the runner owner, and Sheet1 stays', () => {
  const s = subject();
  s.spreadsheet.insertSheet('Sheet1');
  // Like Sheets, a missing sheet is null here (getSheetData_ turns it into "Sheet not found").
  assert.equal(s.spreadsheet.getSheetByName('users'), null);
  assert.equal(s.context.setupOpenPockets().ok, true);
  assert.deepEqual(s.spreadsheet.sheets.map((sheet) => sheet.name), ['Sheet1', 'transactions', 'businesses', 'categories', 'users', 'settings', 'receipt_items', 'receipts']);
  assert.deepEqual(s.spreadsheet.getSheetByName('users')!.values.slice(1).map((row) => row.slice(0, 4)), [['owner@example.com', 'owner@example.com', 'owner', true]]);
  assert.doesNotMatch(s.logs.join(' '), /error/);
});

test('some sheets without users: nobody becomes owner and nothing is added', () => {
  const s = subject();
  s.spreadsheet.insertSheet('Sheet1');
  s.spreadsheet.insertSheet('transactions');
  s.spreadsheet.insertSheet('businesses');
  const before = s.snapshot();
  for (const email of ['owner@example.com', 'stranger@example.com']) {
    s.as(email);
    assert.equal(s.context.setupOpenPockets().ok, false);
    assert.equal(s.snapshot(), before);
    assert.equal(s.spreadsheet.getSheetByName('users'), null);
  }
});

test('before setup, the app endpoints ask for setupOpenPockets instead of failing with an internal error', () => {
  const s = subject();
  s.spreadsheet.insertSheet('Sheet1');
  const calls: [string, () => ApiResponse<unknown>][] = [['getBootstrap', () => s.context.getBootstrap()], ['getAdminData', () => s.context.getAdminData()], ['runEnsureSchema', () => s.context.runEnsureSchema()],
    ['getDashboard', () => s.context.getDashboard({ period: 'month', date: '2026-09-10' } as unknown as Parameters<typeof s.context.getDashboard>[0])], ['listTransactions', () => s.context.listTransactions({} as unknown as Parameters<typeof s.context.listTransactions>[0])]];
  for (const [name, call] of calls) {
    const result = call() as ApiFailure;
    assert.equal(result.ok, false, name);
    assert.equal(result.error.code, 'SETUP_REQUIRED', name);
    assert.match(result.error.message, /setupOpenPockets/, name);
  }
  assert.doesNotMatch(s.logs.join(' '), /error/);
  assert.deepEqual(s.spreadsheet.sheets.map((sheet) => sheet.name), ['Sheet1']);
});
