import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { loadAppsScript } from './helpers/apps-script-env.ts';
import type { Loosened } from './helpers/apps-script-env.ts';

const projectRoot = path.resolve(import.meta.dirname, '..');
const FILES = ['ApiResponse.js', 'Config.js', 'SheetRepo.js', 'AuthService.js', 'GeneralSettings.js', 'SheetProtection.js'].map((name) => path.join(projectRoot, 'dist', name));

type Cell = string | number | boolean;

// The spreadsheet's file owner can never be removed from a protection, as in Apps Script.
class Protection {
  editors: string[]; warningOnly = false; domainEdit = false; description = ''; calls = 0; fileOwner: string;
  constructor(editors: string[], fileOwner: string) { this.editors = editors.slice(); this.fileOwner = fileOwner; }
  getEditors() { return this.editors.map((email) => ({ getEmail: () => email })); }
  addEditors(emails: string[]) { this.calls += 1; emails.forEach((email) => { if (this.editors.indexOf(email) < 0) this.editors.push(email); }); return this; }
  removeEditors(emails: string[]) { this.calls += 1; this.editors = this.editors.filter((email) => email === this.fileOwner || emails.indexOf(email) < 0); return this; }
  isWarningOnly() { return this.warningOnly; }
  setWarningOnly(value: boolean) { this.calls += 1; this.warningOnly = value; return this; }
  canDomainEdit(): boolean { throw new Error('not a Google Workspace domain'); }
  setDomainEdit(value: boolean) { this.calls += 1; this.domainEdit = value; return this; }
  getDescription() { return this.description; }
  setDescription(value: string) { this.calls += 1; this.description = value; return this; }
}

class Sheet {
  name: string; values: Cell[][]; protections: Protection[] = []; protects = 0; fileOwner: string; sharedEditors: string[];
  constructor(name: string, values: Cell[][], fileOwner: string, sharedEditors: string[]) { this.name = name; this.values = values; this.fileOwner = fileOwner; this.sharedEditors = sharedEditors; }
  getName() { return this.name; }
  getLastRow() { return this.values.length; }
  getLastColumn() { return Math.max(0, ...this.values.map((row) => row.length)); }
  getRange(row: number, column: number, rows = 1, columns = 1) {
    const sheet = this;
    return {
      getValues: () => Array.from({ length: rows }, (_, r) => Array.from({ length: columns }, (_, c) => sheet.values[row - 1 + r]?.[column - 1 + c] ?? '')),
      getDisplayValues: () => Array.from({ length: rows }, (_, r) => Array.from({ length: columns }, (_, c) => String(sheet.values[row - 1 + r]?.[column - 1 + c] ?? '')))
    };
  }
  getProtections(type: string) { assert.equal(type, 'SHEET'); return this.protections.slice(); }
  // A new protection starts with everyone who can edit the file, as in Apps Script.
  protect() { this.protects += 1; const protection = new Protection([this.fileOwner].concat(this.sharedEditors), this.fileOwner); this.protections.push(protection); return protection; }
}

const OWNER = 'owner@example.com';
const MEMBER = 'member@example.com';

function data(users: Cell[][] = [[OWNER, 'Owner', 'owner', true], [MEMBER, 'Member', 'member', true]]) {
  const shared = [MEMBER];
  const sheet = (name: string, values: Cell[][]) => new Sheet(name, values, OWNER, shared);
  return [
    sheet('transactions', [['id', 'amount'], ['t1', 100]]),
    sheet('users', ([['email', 'display_name', 'role', 'active']] as Cell[][]).concat(users)),
    sheet('settings', [['key', 'value'], ['timezone', 'Asia/Bangkok']]),
    sheet('businesses', [['id', 'name_th'], ['household', 'บ้าน']]),
    sheet('categories', [['id', 'business_id'], ['c1', 'household']])
  ];
}

function subject(options: { email?: string; sheets?: Sheet[] } = {}) {
  const sheets = options.sheets || data();
  const spreadsheet = { getSheets: () => sheets.slice(), getSheetByName: (name: string) => sheets.find((sheet) => sheet.name === name) || null };
  const logs: string[] = [];
  const context = loadAppsScript(FILES, {
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => null }) },
    SpreadsheetApp: { getActiveSpreadsheet: () => spreadsheet, ProtectionType: { SHEET: 'SHEET', RANGE: 'RANGE' } },
    LockService: { getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} }) },
    Session: { getActiveUser: () => ({ getEmail: () => options.email || OWNER }) },
    console: { log: (line: string) => { logs.push(line); }, error: () => {} }
  });
  const byName = (name: string) => sheets.find((sheet) => sheet.name === name)!;
  return { context: context as Loosened<typeof context>, sheets, byName, logs };
}

const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const reportOf = (response: { ok: boolean; data?: unknown }) => { assert.equal(response.ok, true); return response.data; };
const MASTER = ['users', 'settings', 'businesses', 'categories'];

test('protectMasterSheets protects the four master sheets so only the owners can edit them', () => {
  const { context, byName, logs } = subject();
  const response = context.protectMasterSheets();
  assert.equal(response.ok, true, JSON.stringify(response));
  for (const name of MASTER) {
    const protections = byName(name).protections;
    assert.equal(protections.length, 1, name);
    assert.deepEqual(protections[0].editors, [OWNER], name);
    assert.equal(protections[0].warningOnly, false, name);
  }
  assert.equal(byName('transactions').protections.length, 0);
  const report = plain(response.data) as { sheets: { sheet: string; result: string; editors: string[] }[]; owners: string[] };
  assert.deepEqual(report.owners, [OWNER]);
  assert.deepEqual(report.sheets.map((item) => [item.sheet, item.result, item.editors]), MASTER.map((name) => [name, 'protected', [OWNER]]));
  assert.ok(logs.some((line) => line.startsWith('protectMasterSheets ') && line.indexOf('"protected"') > 0));
});

test('running protectMasterSheets again changes nothing and reports every sheet as already protected', () => {
  const { context, byName } = subject();
  context.protectMasterSheets();
  const calls = MASTER.map((name) => byName(name).protections[0].calls);
  const response = context.protectMasterSheets();
  assert.equal(response.ok, true);
  for (const [index, name] of MASTER.entries()) {
    assert.equal(byName(name).protects, 1, name);
    assert.equal(byName(name).protections.length, 1, name);
    assert.equal(byName(name).protections[0].calls, calls[index], name);
  }
  assert.deepEqual((plain(response.data) as { sheets: { result: string }[] }).sheets.map((item) => item.result), ['already', 'already', 'already', 'already']);
});

test('every active owner may edit; inactive owners and members may not', () => {
  const sheets = data([[OWNER, 'Owner', 'owner', true], ['Second@Example.com ', 'Second', 'owner', 'TRUE'], ['old@example.com', 'Old', 'owner', false], [MEMBER, 'Member', 'member', true]]);
  const { context, byName } = subject({ sheets });
  const response = context.protectMasterSheets();
  assert.equal(response.ok, true);
  assert.deepEqual(byName('users').protections[0].editors.slice().sort(), [OWNER, 'second@example.com']);
});

test('an existing protection that lets a member edit, or only warns, is tightened and reported as updated', () => {
  const { context, byName } = subject();
  const loose = byName('settings').protect();
  loose.warningOnly = true;
  const response = context.protectMasterSheets();
  assert.equal(response.ok, true);
  assert.equal(byName('settings').protections.length, 1);
  assert.deepEqual(loose.editors, [OWNER]);
  assert.equal(loose.warningOnly, false);
  assert.equal(loose.description, 'Owners only (protectMasterSheets)');
  assert.deepEqual((plain(response.data) as { sheets: { sheet: string; result: string }[] }).sheets.find((item) => item.sheet === 'settings')!.result, 'updated');
});

test('a member cannot run protectMasterSheets and nothing is protected', () => {
  const { context, byName } = subject({ email: MEMBER });
  const response = context.protectMasterSheets();
  assert.equal(response.ok, false);
  assert.equal(response.error.code, 'UNAUTHORIZED');
  for (const name of MASTER) assert.equal(byName(name).protects, 0, name);
});

test('a missing master sheet stops the run before any sheet is protected', () => {
  const sheets = data().filter((sheet) => sheet.name !== 'categories');
  const { context } = subject({ sheets });
  const response = context.protectMasterSheets();
  assert.equal(response.ok, false);
  for (const sheet of sheets) assert.equal(sheet.protects, 0, sheet.name);
});

test('inspectMasterSheetProtection only reads and reports each sheet before and after protecting', () => {
  const { context, byName, logs } = subject();
  const before = context.inspectMasterSheetProtection();
  assert.equal(before.ok, true);
  const beforeReport = plain(before.data) as { ok: boolean; sheets: { sheet: string; protected: boolean }[] };
  assert.equal(beforeReport.ok, false);
  assert.deepEqual(beforeReport.sheets.map((item) => [item.sheet, item.protected]), MASTER.map((name) => [name, false]));
  for (const name of MASTER) assert.equal(byName(name).protects, 0, name);
  assert.ok(logs.some((line) => line.startsWith('inspectMasterSheetProtection ')));
  context.protectMasterSheets();
  byName('categories').protections[0].editors.push(MEMBER);
  const after = plain(reportOf(context.inspectMasterSheetProtection())) as { ok: boolean; sheets: { sheet: string; protected: boolean; ownersOnly: boolean; editors: string[] }[] };
  assert.equal(after.ok, false);
  assert.deepEqual(after.sheets.map((item) => [item.sheet, item.protected, item.ownersOnly]), [['users', true, true], ['settings', true, true], ['businesses', true, true], ['categories', true, false]]);
  assert.deepEqual(after.sheets[3].editors, [OWNER, MEMBER]);
  byName('categories').protections[0].editors.pop();
  assert.equal((reportOf(context.inspectMasterSheetProtection()) as { ok: boolean }).ok, true);
});

test('a second sheet protection is reported as not owners-only', () => {
  const { context, byName } = subject();
  context.protectMasterSheets();
  byName('users').protect();
  const report = plain(reportOf(context.inspectMasterSheetProtection())) as { ok: boolean; sheets: { sheet: string; protections: number; ownersOnly: boolean }[] };
  assert.equal(report.ok, false);
  assert.deepEqual([report.sheets[0].protections, report.sheets[0].ownersOnly], [2, false]);
});

test('a member cannot run inspectMasterSheetProtection', () => {
  const { context } = subject({ email: MEMBER });
  const response = context.inspectMasterSheetProtection();
  assert.equal(response.ok, false);
  assert.equal(response.error.code, 'UNAUTHORIZED');
});
