import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { loadAppsScript } from './helpers/apps-script-env.ts';
import { FakeSpreadsheet, createSheetsService, createSpreadsheetApp } from './helpers/fake-spreadsheet.ts';

const dist = (name: string) => path.resolve(import.meta.dirname, '..', 'dist', name);

interface FakeFolder { id: string; name: string; parent: string }

// The bound spreadsheet holds the code; a new install makes the data spreadsheet in Finance. Sheets' default Sheet1 of the
// new spreadsheet is removed once the app's sheets exist (P9-M5).
function subject(options: { properties?: Record<string, string>; files?: unknown[] } = {}) {
  const bound = new FakeSpreadsheet();
  let data: FakeSpreadsheet | null = null;
  const properties: Record<string, string> = { ...(options.properties || {}) };
  const folders: FakeFolder[] = [];
  const moves: string[] = [];
  const logs: string[] = [];
  const ownFiles: unknown[] = [...(options.files || [])];
  let email = 'owner@example.com';
  const folder = (id: string, name: string, parent: string) => {
    const made = { id, name, parent };
    folders.push(made);
    return { getId: () => id, createFolder: (child: string) => folder(child + '-id', child, id) };
  };
  const context = loadAppsScript(['Config.js', 'SheetRepo.js', 'ApiResponse.js', 'AuthService.js', 'MasterService.js', 'SavingsService.js', 'GeneralSettings.js', 'AiProviders.js', 'AiProviderAnthropic.js', 'AiProviderGemini.js', 'AiProviderOpenAiCompat.js', 'DateService.js', 'ReceiptCalculation.js', 'TransactionService.js', 'DashboardService.js', 'SheetProtection.js'].map(dist), {
    SpreadsheetApp: { ...createSpreadsheetApp(bound),
      create: (name: string) => { data = new FakeSpreadsheet(); data.getId = () => 'data-id'; data.insertSheet('Sheet1'); (data as FakeSpreadsheet & { name?: string }).name = name; return data; },
      openById: (id: string) => { if (data && id === 'data-id') return data; throw new Error('not found ' + id); } },
    Sheets: createSheetsService(bound),
    PropertiesService: { getUserProperties: () => ({ getProperty: (key: string) => properties[key] || null, setProperty: (key: string, value: string) => { properties[key] = value; } }) },
    DriveApp: { getFilesByName: () => { const files = [...ownFiles]; return { hasNext: () => files.length > 0, next: () => files.shift()! }; }, getRootFolder: () => ({ createFolder: (name: string) => folder(name + '-id', name, 'root') }), getFileById: (id: string) => ({ moveTo: () => { moves.push(id); }, getOwner: () => ({ getEmail: () => 'owner@example.com' }) }) }, Date, Session: { getActiveUser: () => ({ getEmail: () => email }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    Utilities: { getUuid: () => 'uuid', formatDate: () => '2026-09-10T12:00:00+07:00' },
    console: { log: (text: string) => logs.push(String(text)), warn() {}, error: (text: unknown) => logs.push('error ' + String(text)) }
  });
  const current = () => data || bound;
  const snapshot = () => JSON.stringify([bound, data].map((item) => item && item.sheets.map((sheet) => [sheet.name, sheet.values])).concat([folders, moves, properties] as never[]));
  return { context, bound, get spreadsheet() { return current(); }, properties, folders, moves, logs, snapshot, as: (next: string) => { email = next; } };
}

test('setupOpenPockets is listed in the editor (no trailing _) and the first run makes the sheets with the runner as owner', () => {
  const s = subject();
  assert.equal(typeof s.context.setupOpenPockets, 'function');
  assert.equal(s.context.setupOpenPockets().ok, true);
  assert.deepEqual(s.spreadsheet.sheets.map((sheet) => sheet.name), ['transactions', 'businesses', 'categories', 'users', 'settings', 'receipt_items', 'receipts', 'savings']);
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

test('an empty users sheet takes the runner as the first owner only when the runner owns the spreadsheet in Drive', () => {
  const s = subject();
  s.context.setupOpenPockets();
  const users = s.spreadsheet.getSheetByName('users')!;
  users.values.splice(1);
  s.as('first@example.com');
  assert.equal(s.context.setupOpenPockets().ok, false);
  assert.deepEqual(users.values.slice(1), []);
  s.as('owner@example.com');
  assert.equal(s.context.setupOpenPockets().ok, true);
  assert.deepEqual(users.values.slice(1).map((row) => row.slice(0, 4)), [['owner@example.com', 'owner@example.com', 'owner', true]]);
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

test('a new spreadsheet with only its default Sheet1: the first run makes the sheets and the runner owner, and the new data spreadsheet keeps no Sheet1 (P9-M5)', () => {
  const s = subject();
  s.spreadsheet.insertSheet('Sheet1');
  // Like Sheets, a missing sheet is null here (getSheetData_ turns it into "Sheet not found").
  assert.equal(s.spreadsheet.getSheetByName('users'), null);
  assert.equal(s.context.setupOpenPockets().ok, true);
  assert.deepEqual(s.spreadsheet.sheets.map((sheet) => sheet.name), ['transactions', 'businesses', 'categories', 'users', 'settings', 'receipt_items', 'receipts', 'savings']);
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

test('a new install makes Finance, Finance/receipts and the OpenPockets data spreadsheet in Finance, and writes both ids', () => {
  const s = subject();
  s.bound.insertSheet('Sheet1');
  assert.equal(s.context.setupOpenPockets().ok, true);
  assert.deepEqual(s.folders, [{ id: 'Finance-id', name: 'Finance', parent: 'root' }, { id: 'receipts-id', name: 'receipts', parent: 'Finance-id' }]);
  assert.notEqual(s.spreadsheet, s.bound);
  assert.equal((s.spreadsheet as FakeSpreadsheet & { name?: string }).name, 'OpenPockets data');
  assert.deepEqual(s.properties, { DATA_SPREADSHEET_ID: 'data-id' });
  const settings = s.spreadsheet.getSheetByName('settings')!.values;
  assert.deepEqual(settings.filter((row) => row[0] === 'drive_root_folder_id'), [['drive_root_folder_id', 'receipts-id']]);
  // Only the data spreadsheet goes in Finance: Finance is what members are shared on, so the bound one (the code) stays out.
  assert.deepEqual(s.moves, ['data-id']);
  assert.deepEqual(s.bound.sheets.map((sheet) => sheet.name), ['Sheet1']);
});

test('a second run of a new install changes nothing: no second Finance, spreadsheet or property', () => {
  const s = subject();
  s.context.setupOpenPockets();
  const first = s.snapshot();
  assert.equal(s.context.setupOpenPockets().ok, true);
  assert.equal(s.snapshot(), first);
  assert.equal(s.folders.length, 2);
});

test('an existing install (app sheets in the bound spreadsheet, no DATA_SPREADSHEET_ID) changes nothing and gets no Finance', () => {
  const s = subject();
  s.context.initializeSheets_(); // a v0.1.0 install: the sheets are in the bound spreadsheet
  const before = s.snapshot();
  assert.equal(s.context.setupOpenPockets().ok, true);
  assert.equal(s.snapshot(), before);
  assert.deepEqual(s.folders, []);
  assert.equal(s.spreadsheet, s.bound);
});

test('with DATA_SPREADSHEET_ID already set, setup opens that id (never the bound spreadsheet) and makes no folder', () => {
  const again = subject({ properties: { DATA_SPREADSHEET_ID: 'other-id' } });
  assert.equal(again.context.setupOpenPockets().ok, false);
  assert.deepEqual(again.folders, []);
  assert.deepEqual(again.bound.sheets, []);
});

const MASTER = ['users', 'settings', 'businesses', 'categories'];
const protectionsOf = (spreadsheet: FakeSpreadsheet) => spreadsheet.sheets.map((sheet) => [sheet.name, (sheet.protections || []).map((item) => [item.editors.slice(), item.warningOnly, item.description])]);

test('a new install protects the four master sheets so only the first owner can edit them (#17)', () => {
  const s = subject();
  assert.equal(s.context.setupOpenPockets().ok, true);
  for (const sheet of s.spreadsheet.sheets) {
    const expected = MASTER.indexOf(sheet.name) >= 0 ? [[['owner@example.com'], false, 'Owners only (protectMasterSheets)']] : [];
    assert.deepEqual(JSON.parse(JSON.stringify((sheet.protections || []).map((item) => [item.editors, item.warningOnly, item.description]))), expected, sheet.name);
  }
  assert.match(s.logs.join(' '), /setupOpenPockets protectMasterSheets .*"result":"protected"/);
});

test('running setupOpenPockets again leaves the protections as they are', () => {
  const s = subject();
  s.context.setupOpenPockets();
  const first = JSON.stringify(protectionsOf(s.spreadsheet));
  const protections = s.spreadsheet.sheets.map((sheet) => (sheet.protections || []).slice());
  assert.equal(s.context.setupOpenPockets().ok, true);
  assert.equal(JSON.stringify(protectionsOf(s.spreadsheet)), first);
  s.spreadsheet.sheets.forEach((sheet, index) => assert.deepEqual(sheet.protections || [], protections[index], sheet.name));
});

test('an existing user who runs setupOpenPockets again gets no protection: protectMasterSheets is run once by hand', () => {
  const s = subject();
  s.context.setupOpenPockets();
  s.spreadsheet.sheets.forEach((sheet) => { sheet.protections = []; });
  assert.equal(s.context.setupOpenPockets().ok, true);
  assert.ok(s.spreadsheet.sheets.every((sheet) => !(sheet.protections || []).length));
  assert.equal(s.context.protectMasterSheets().ok, true);
  assert.deepEqual(MASTER.map((name) => s.spreadsheet.getSheetByName(name)!.protections!.length), [1, 1, 1, 1]);
});

// P5 (savings): a split install from before the savings sheet gets it in the data spreadsheet from runEnsureSchema or a
// second setupOpenPockets, never in the bound spreadsheet, and the other sheets keep their rows.
for (const [label, run] of [['runEnsureSchema', 'runEnsureSchema'], ['a second setupOpenPockets', 'setupOpenPockets']] as const) {
  test(`an existing split install without the savings sheet gets it in the data spreadsheet from ${label}`, () => {
    const s = subject();
    s.context.setupOpenPockets();
    const data = s.spreadsheet;
    data.sheets = data.sheets.filter((sheet) => sheet.name !== 'savings');
    const before = JSON.stringify(data.sheets.map((sheet) => [sheet.name, sheet.values]));
    assert.equal(s.context.savingsSheetExists_(), false);
    assert.throws(() => s.context.requireSavingsSheet_(), (error: AppError) => error.code === 'SCHEMA_UPDATE_REQUIRED');
    assert.equal(s.context[run]().ok, true);
    assert.equal(s.spreadsheet, data);
    const savings = data.getSheetByName('savings')!.values;
    assert.equal(savings.length, 1);
    assert.deepEqual([savings[0][0], savings[0].includes('goal_id'), savings[0].includes('withdraw_id')], ['id', true, true]);
    assert.equal(s.bound.getSheetByName('savings'), null);
    assert.equal(JSON.stringify(data.sheets.filter((sheet) => sheet.name !== 'savings').map((sheet) => [sheet.name, sheet.values])), before);
  });
}

// docs/23 stage 2: a new install starts in English; an install made before this has no language row and stays Thai.
test('a new install writes language=en once; a second run keeps a language the owner chose', () => {
  const s = subject();
  s.bound.insertSheet('Sheet1');
  assert.equal(s.context.setupOpenPockets().ok, true);
  const language = () => s.spreadsheet.getSheetByName('settings')!.values.filter((row) => row[0] === 'language').map((row) => row[1]);
  assert.deepEqual(language(), ['en']);
  assert.equal(s.context.appLanguageFrom_({ language: 'en' }), 'en');
  s.context.withMasterLock_(() => s.context.saveAppLanguage_('ja'));
  assert.equal(s.context.setupOpenPockets().ok, true);
  assert.deepEqual(language(), ['ja']);
});

test('an install with users and no language row gets no language row from setupOpenPockets, so its screens stay Thai', () => {
  const s = subject();
  s.context.setupOpenPockets();
  const sheet = s.spreadsheet.getSheetByName('settings')!;
  sheet.values = sheet.values.filter((row) => row[0] !== 'language');
  assert.equal(s.context.setupOpenPockets().ok, true);
  assert.deepEqual(sheet.values.filter((row) => row[0] === 'language'), []);
  assert.equal(s.context.appLanguageFrom_(Object.fromEntries(sheet.values.slice(1).map((row) => [row[0], row[1]]))), 'th');
});
