import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { loadAppsScript } from './helpers/apps-script-env.ts';
import type { Loosened } from './helpers/apps-script-env.ts';

const projectRoot = path.resolve(import.meta.dirname, '..');
const FILES = ['ApiResponse.js', 'Config.js', 'SheetRepo.js', 'AuthService.js', 'GeneralSettings.js', 'DataSplit.js'].map((name) => path.join(projectRoot, 'dist', name));

type Cell = string | number | boolean | Date;

class Sheet {
  name: string; values: Cell[][]; formulas: Record<string, string>; writes: number;
  constructor(name: string, values: Cell[][], formulas: Record<string, string> = {}) { this.name = name; this.values = values; this.formulas = formulas; this.writes = 0; }
  hidden = false;
  getName() { return this.name; }
  isSheetHidden() { return this.hidden; }
  setName(name: string) { this.name = name; return this; }
  getLastRow() { return this.values.length; }
  getLastColumn() { return Math.max(0, ...this.values.map((row) => row.length)); }
  getRange(row: number, column: number, rows = 1, columns = 1) {
    const sheet = this;
    return {
      getValues: () => Array.from({ length: rows }, (_, r) => Array.from({ length: columns }, (_, c) => sheet.values[row - 1 + r]?.[column - 1 + c] ?? '')),
      getFormulas: () => Array.from({ length: rows }, (_, r) => Array.from({ length: columns }, (_, c) => sheet.formulas[(row + r) + ',' + (column + c)] || '')),
      getDisplayValues: () => Array.from({ length: rows }, (_, r) => Array.from({ length: columns }, (_, c) => String(sheet.values[row - 1 + r]?.[column - 1 + c] ?? ''))),
      setValues: () => { sheet.writes += 1; }
    };
  }
  copyTo(target: Spreadsheet) {
    const copy = new Sheet('Copy of ' + this.name, this.values.map((row) => row.slice()), { ...this.formulas });
    target.sheets.push(copy);
    return copy;
  }
}

class Spreadsheet {
  id: string; name: string; sheets: Sheet[];
  constructor(id: string, name: string, sheets: Sheet[]) { this.id = id; this.name = name; this.sheets = sheets; }
  getId() { return this.id; }
  getName() { return this.name; }
  getSheets() { return this.sheets.slice(); }
  getSheetByName(name: string) { return this.sheets.find((sheet) => sheet.name === name) || null; }
  deleteSheet(sheet: Sheet) { this.sheets = this.sheets.filter((item) => item !== sheet); }
}

function bound(email = 'owner@example.com') {
  return new Spreadsheet('bound-id', 'Finance', [
    new Sheet('transactions', [['id', 'amount', 'payment_total_satang'], ['t1', 100, 10000], ['t2', 250.5, 25050]]),
    new Sheet('users', [['email', 'display_name', 'role', 'active'], [email, 'Owner', 'owner', true], ['member@example.com', 'Member', 'member', true]]),
    new Sheet('settings', [['key', 'value'], ['drive_root_folder_id', 'receipts-folder']])
  ]);
}

function subject(options: { properties?: Record<string, string>; email?: string; spreadsheets?: Spreadsheet[] } = {}) {
  const active = bound();
  const opened: string[] = [];
  const properties: Record<string, string> = { ...(options.properties || {}) };
  const spreadsheets = [active].concat(options.spreadsheets || []);
  const moved: string[] = [];
  const context = loadAppsScript(FILES, {
    PropertiesService: { getScriptProperties: () => ({ getProperty: (key: string) => properties[key] || null, setProperty: (key: string, value: string) => { properties[key] = value; }, deleteProperty: (key: string) => { delete properties[key]; } }) },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => active,
      openById: (id: string) => { opened.push(id); const found = spreadsheets.find((item) => item.id === id); if (!found) throw new Error('not found'); return found; },
      create: (name: string) => { const created = new Spreadsheet('new-id', name, [new Sheet('Sheet1', [])]); spreadsheets.push(created); return created; }
    },
    DriveApp: {
      getFolderById: () => ({ getParents: () => { let left = 1; return { hasNext: () => left > 0, next: () => { left -= 1; return { getName: () => 'Finance' }; } }; } }),
      getFileById: (id: string) => ({ moveTo: () => { moved.push(id); } })
    },
    Utilities: { DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' }, computeDigest: (_: string, text: string) => text, base64Encode: (text: string) => text },
    LockService: { getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} }) },
    Session: { getActiveUser: () => ({ getEmail: () => options.email || 'owner@example.com' }) },
    console: { log: () => {}, error: () => {} }
  });
  // The fakes cover only what the split tools call.
  return { context: context as Loosened<typeof context>, active, opened, properties, spreadsheets, moved };
}

test('without DATA_SPREADSHEET_ID the bound spreadsheet holds the data', () => {
  const { context, active, opened } = subject();
  assert.equal(context.dataSpreadsheet_(), active);
  assert.deepEqual(opened, []);
});

test('with DATA_SPREADSHEET_ID the data spreadsheet is opened by id, once per execution', () => {
  const data = bound();
  data.id = 'data-id';
  const { context, opened } = subject({ properties: { DATA_SPREADSHEET_ID: 'data-id' }, spreadsheets: [data] });
  assert.equal(context.dataSpreadsheet_(), data);
  assert.equal(context.readAll_('transactions').length, 2);
  assert.deepEqual(opened, ['data-id']);
});

test('compareSpreadsheets_ matches a faithful copy and reports each difference', () => {
  const { context } = subject();
  const left = bound();
  const right = bound();
  assert.equal(context.compareSpreadsheets_(left, right).match, true);
  right.sheets[0].values[2][1] = 250;
  right.sheets[1].values.pop();
  right.sheets[2].formulas['1,1'] = '=1';
  const result = context.compareSpreadsheets_(left, right);
  assert.equal(result.match, false);
  assert.ok(result.differences.some((line: string) => line.startsWith('transactions amount totals')));
  assert.ok(result.differences.some((line: string) => line.startsWith('transactions lastRow')));
  assert.ok(result.differences.some((line: string) => line.startsWith('users rows')));
  assert.ok(result.differences.some((line: string) => line.startsWith('settings formulas')));
  const middle = bound();
  middle.sheets[0].values[1][0] = 't9';
  assert.ok(context.compareSpreadsheets_(left, middle).differences.some((line: string) => line.startsWith('transactions valuesHash')));
  const broken = bound();
  broken.sheets[2].values[1][1] = '#REF!';
  broken.sheets[1].hidden = true;
  const brokenResult = context.compareSpreadsheets_(left, broken);
  assert.ok(brokenResult.differences.some((line: string) => line === 'settings: 1 error cells in target'));
  assert.ok(brokenResult.differences.some((line: string) => line.startsWith('users hidden')));
  right.sheets.reverse();
  assert.ok(context.compareSpreadsheets_(left, right).differences[0].startsWith('sheet order'));
});

test('copyToDataSpreadsheet copies every sheet in order into Finance without writing to the source', () => {
  const { context, active, properties, spreadsheets, moved } = subject();
  const response = context.copyToDataSpreadsheet();
  assert.equal(response.ok, true);
  const target = spreadsheets.find((item) => item.id === 'new-id')!;
  assert.deepEqual(target.sheets.map((sheet) => sheet.name), ['transactions', 'users', 'settings']);
  assert.equal(target.name, 'OpenPockets data');
  assert.deepEqual(moved, ['new-id']);
  assert.equal(properties.STAGED_DATA_SPREADSHEET_ID, 'new-id');
  assert.equal(properties.DATA_SPREADSHEET_ID, undefined);
  assert.equal((response.data as { match: boolean }).match, true);
  assert.ok(active.sheets.every((sheet) => sheet.writes === 0));
});

test('copyToDataSpreadsheet refuses once DATA_SPREADSHEET_ID is set', () => {
  const data = bound();
  data.id = 'data-id';
  const { context, spreadsheets } = subject({ properties: { DATA_SPREADSHEET_ID: 'data-id' }, spreadsheets: [data] });
  assert.equal(context.copyToDataSpreadsheet().ok, false);
  assert.equal(spreadsheets.length, 2);
});

test('the split tools are limited to an owner', () => {
  const { context, spreadsheets } = subject({ email: 'member@example.com' });
  for (const name of ['inspectDataSpreadsheet', 'backupSpreadsheet', 'copyToDataSpreadsheet', 'compareDataSpreadsheet', 'switchToDataSpreadsheet'] as const) {
    const response = context[name]();
    assert.equal(response.ok, false);
    assert.equal(response.error!.code, 'UNAUTHORIZED');
  }
  assert.equal(spreadsheets.length, 1);
});

test('compareDataSpreadsheet compares the bound spreadsheet with the staged copy', () => {
  const staged = bound();
  staged.id = 'staged-id';
  const { context } = subject({ properties: { STAGED_DATA_SPREADSHEET_ID: 'staged-id' }, spreadsheets: [staged] });
  const response = context.compareDataSpreadsheet();
  assert.equal(response.ok, true);
  assert.equal((response.data as { match: boolean; targetId: string }).match, true);
  assert.equal((response.data as { targetId: string }).targetId, 'staged-id');
});

test('switchToDataSpreadsheet sets DATA_SPREADSHEET_ID to the staged copy only when it matches', () => {
  const staged = bound();
  staged.id = 'staged-id';
  const { context, properties, opened } = subject({ properties: { STAGED_DATA_SPREADSHEET_ID: 'staged-id' }, spreadsheets: [staged] });
  const response = context.switchToDataSpreadsheet();
  assert.equal(response.ok, true);
  assert.equal((response.data as { switched: boolean }).switched, true);
  assert.equal(properties.DATA_SPREADSHEET_ID, 'staged-id');
  assert.equal(properties.STAGED_DATA_SPREADSHEET_ID, undefined);
  assert.deepEqual(opened, ['staged-id']);
});

test('switchToDataSpreadsheet changes nothing and reports the differences when the copy does not match', () => {
  const staged = bound();
  staged.id = 'staged-id';
  staged.sheets[0].values.push(['t3', 5, 500]);
  const { context, properties } = subject({ properties: { STAGED_DATA_SPREADSHEET_ID: 'staged-id' }, spreadsheets: [staged] });
  const response = context.switchToDataSpreadsheet();
  assert.equal(response.ok, true);
  const data = response.data as { switched: boolean; differences: string[] };
  assert.equal(data.switched, false);
  assert.ok(data.differences.some((line) => line.startsWith('transactions rows')));
  assert.deepEqual(properties, { STAGED_DATA_SPREADSHEET_ID: 'staged-id' });
});

test('switchToDataSpreadsheet refuses without a staged copy or once DATA_SPREADSHEET_ID is set', () => {
  const none = subject();
  assert.equal(none.context.switchToDataSpreadsheet().ok, false);
  assert.deepEqual(none.properties, {});
  const data = bound();
  data.id = 'data-id';
  const set = subject({ properties: { DATA_SPREADSHEET_ID: 'data-id', STAGED_DATA_SPREADSHEET_ID: 'staged-id' }, spreadsheets: [data] });
  assert.equal(set.context.switchToDataSpreadsheet().ok, false);
  assert.deepEqual(set.properties, { DATA_SPREADSHEET_ID: 'data-id', STAGED_DATA_SPREADSHEET_ID: 'staged-id' });
});
