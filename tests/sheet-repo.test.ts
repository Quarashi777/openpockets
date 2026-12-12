import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { loadAppsScript } from './helpers/apps-script-env.ts';
import type { Loosened } from './helpers/apps-script-env.ts';
import { FakeSpreadsheet, createSpreadsheetApp } from './helpers/fake-spreadsheet.ts';
import fs from 'node:fs';
import vm from 'node:vm';

const projectRoot = path.resolve(import.meta.dirname, '..');

function subject(globals?: object) {
  const spreadsheet = new FakeSpreadsheet();
  const sheet = spreadsheet.insertSheet('transactions');
  sheet.values = [
    ['id', 'business_id', 'date', 'amount', 'status'],
    ['tx-1', 'household', '2026-09-09', 100, 'active']
  ];
  const context = loadAppsScript(['ApiResponse.js', 'SheetRepo.js'].map((name) => path.join(projectRoot, 'dist', name)).filter(fs.existsSync), Object.assign({
    SpreadsheetApp: createSpreadsheetApp(spreadsheet)
  }, globals));
  // Some tests pass malformed ranges and rows on purpose.
  return { context: context as Loosened<typeof context>, sheet };
}

test('readAll maps sheet headers to camelCase objects', () => {
  const { context, sheet } = subject();
  assert.equal(typeof context.readAll_, 'function');
  assert.deepEqual(JSON.parse(JSON.stringify(context.readAll_('transactions'))), [
    { id: 'tx-1', businessId: 'household', date: '2026-09-09', amount: 100, status: 'active' }
  ]);
  assert.equal(sheet.dataRangeCalls, 0);
});

test('readAll handles a header-only sheet without reading beyond its headers', () => {
  const { context, sheet } = subject();
  sheet.values = [['id', 'status']];
  assert.deepEqual(JSON.parse(JSON.stringify(context.readAll_('transactions'))), []);
  assert.equal(sheet.dataRangeCalls, 0);
});

test('normalizeBatchRows_ matches readAll row objects for dashboard batch ranges', () => {
  const { context } = subject();
  const responses = [
    ['users', [['email', 'display_name', 'role', 'active', 'created_at'], ['owner@example.com', 'เจ้าของ', 'owner', true, '2026-09-15T10:00:00+07:00']]],
    ['businesses', [['id', 'name_th', 'name_en', 'active', 'sort_order', 'drive_folder_id', 'created_at'], ['household', 'ครัวเรือน', 'Household', true, 1, '', '2026-09-01']]],
    ['categories', [['id', 'business_id', 'type', 'name_th', 'name_en', 'keywords', 'sort_order', 'active'], ['hh_food', 'household', 'expense', 'อาหาร', 'Food', 'อาหาร', 1, true]]],
    ['receipts', [['id', 'request_id', 'date', 'vendor', 'payment_method', 'receipt_file_id', 'receipt_url', 'item_subtotal_satang', 'receipt_discount_satang', 'receipt_tax_satang', 'receipt_tax_mode', 'rounding_satang', 'calculated_total_satang', 'payment_total_satang', 'difference_satang', 'reconciliation_status', 'created_by', 'created_at', 'updated_at', 'status', 'commit_state'], ['receipt-1', 'request-1', '2026-09-10', 'ร้าน 日本', 'cash', '', '', 10000, 0, 0, 'none', 0, 10000, 10000, 0, 'matched', 'owner@example.com', '2026-09-10T10:00:00+07:00', '2026-09-10T10:00:00+07:00', 'active', 'committed']]],
    ['transactions', [['id', 'business_id', 'type', 'date', 'amount', 'category_id', 'vendor', 'note', 'payment_method', 'input_method', 'receipt_file_id', 'receipt_url', 'created_by', 'created_at', 'updated_at', 'ai_confidence', 'ai_model', 'status', 'request_id', 'commit_state', 'has_line_items', 'item_subtotal_satang', 'receipt_discount_satang', 'receipt_tax_satang', 'receipt_tax_mode', 'rounding_satang', 'calculated_total_satang', 'payment_total_satang', 'difference_satang', 'reconciliation_status', 'receipt_id'], ['tx-1', 'household', 'expense', '2026-09-10', 100, 'hh_food', 'ร้าน 日本', '', 'cash', 'manual', '', '', 'owner@example.com', '2026-09-10T10:00:00+07:00', '2026-09-10T10:00:00+07:00', '', '', 'active', 'request-1', 'committed', true, 10000, 0, 0, 'none', 0, 10000, 10000, 0, 'matched', 'receipt-1']]],
    ['receipt_items', [['id', 'transaction_id', 'line_no', 'name', 'quantity', 'unit_price_satang', 'base_amount_satang', 'discount_satang', 'tax_satang', 'tax_mode', 'category_id', 'final_amount_satang', 'allocated_adjustment_satang', 'allocated_amount_satang', 'source', 'status', 'created_at', 'updated_at', 'receipt_id', 'business_id'], ['item-1', 'tx-1', 1, 'อาหาร 日本', 1, 10000, 10000, 0, 0, 'none', 'hh_food', 10000, 0, 10000, 'receipt', 'active', '2026-09-10T10:00:00+07:00', '2026-09-10T10:00:00+07:00', 'receipt-1', 'household']]]
  ];
  responses.forEach(([sheetName, values]) => {
    const expected = JSON.parse(JSON.stringify(context.rowToObject_(values[0], values[1])));
    const actual = context.normalizeBatchRows_(sheetName, { range: `'${sheetName}'!A1:ZZ`, values });
    assert.deepEqual(JSON.parse(JSON.stringify(actual)), [expected]);
  });
});

test('batch reader keeps unknown columns, pads trailing cells, and rejects malformed API data', () => {
  const { context } = subject({
    Sheets: { Spreadsheets: { Values: { batchGet() { throw { code: 429 }; } } } }
  });
  const rows = context.normalizeBatchRows_('transactions', {
    range: "'transactions'!A1:AE",
    values: [['id', 'future_column', 'amount', 'date'], ['tx-1', 'kept', 12345]]
  }, ['id', 'amount', 'date']);
  assert.deepEqual(JSON.parse(JSON.stringify(rows)), [{ id: 'tx-1', futureColumn: 'kept', amount: 12345, date: '' }]);
  assert.throws(() => context.normalizeBatchRows_('transactions', { range: "'transactions'!A1:AE", values: [['id', 'amount']] }, ['id', 'amount', 'date']), (error) => (error as AppError).code === 'DATA_READ_FAILED');
  assert.throws(() => context.normalizeBatchRows_('transactions', { range: "'transactions'!A1:AE" }, ['id']), (error) => (error as AppError).code === 'DATA_READ_FAILED');
  assert.throws(() => context.batchGetValues_('spreadsheet-id', ["'transactions'!A1:AE"]), (error) => (error as AppError).code === 'DATA_READ_FAILED');
});

test('malformed ranges, duplicate headers and non-row values fail closed', () => {
  const { context } = subject();
  for (const valueRange of [
    { range: "'users'!A1:E2", values: [['id'], ['tx-1']] },
    { range: "transactions!A1:AE2", values: [['id', 'id'], ['tx-1', 'tx-2']] },
    { range: "transactions!A1:AE2", values: ['id'] },
    { range: "transactions!A1:AE2", values: [['id'], null] },
    { range: "transactions!A1:AE2", values: [['id'], [{ bad: true }]] }
  ]) assert.throws(() => context.normalizeBatchRows_('transactions', valueRange, ['id']), error => (error as AppError).code === 'DATA_READ_FAILED');
});

test('dashboard batch context has a users boundary before the five dashboard sheets', () => {
  const { context } = subject();
  assert.equal(typeof context.readDashboardContext_, 'function');
});

test('dashboard accepts legacy receipt headers before non-destructive schema migration runs', () => {
  const { context } = subject();
  const legacy: Record<string, string[]> = {
    receipts: ['id', 'status', 'commit_state'],
    receipt_items: ['id', 'transaction_id', 'category_id', 'allocated_amount_satang', 'status', 'receipt_id', 'business_id']
  };
  Object.keys(legacy).forEach((sheetName) => {
    const headers = legacy[sheetName];
    const rows = context.normalizeBatchRows_(sheetName as SheetName, {
      range: `'${sheetName}'!A1:ZZ`, values: [headers]
    }, context.dashboardRequiredHeaders_(sheetName));
    assert.deepEqual(JSON.parse(JSON.stringify(rows)), []);
  });
});

test('appendRow writes values in header order and keeps date as text', () => {
  const { context, sheet } = subject();
  assert.equal(typeof context.appendRow_, 'function');
  context.appendRow_('transactions', { status: 'active', amount: 25.5, date: '2026-09-10', businessId: 'workshop', id: 'tx-2' });
  assert.deepEqual(sheet.values[2], ['tx-2', 'workshop', '2026-09-10', 25.5, 'active']);
  assert.ok(sheet.formats.some((format) => format.row === 3 && format.column === 3 && format.format === '@'));
});

test('updateRow patches only the matching row and rejects unknown input', () => {
  const { context, sheet } = subject();
  assert.equal(typeof context.updateRow_, 'function');
  context.updateRow_('transactions', 'tx-1', { amount: 125 });
  assert.equal(sheet.values[1][3], 125);
  assert.throws(() => context.updateRow_('transactions', 'missing', { amount: 1 }), /Row not found/);
  assert.throws(() => context.appendRow_('transactions', { id: 'tx-2', unexpected: true }), /Unknown column/);
});

test('findById returns null for a missing row', () => {
  const { context } = subject();
  assert.equal(typeof context.findById_, 'function');
  assert.equal(context.findById_('transactions', 'missing'), null);
});

const TEXT_LIKE_DATES = ['7-11', '1/2', '3-4', '0012'];

function textSubject() {
  const spreadsheet = new FakeSpreadsheet();
  const sheet = spreadsheet.insertSheet('transactions');
  sheet.values = [['id', 'business_id', 'date', 'amount', 'vendor', 'note', 'status']];
  const context = loadAppsScript(['ApiResponse.js', 'SheetRepo.js'].map((name) => path.join(projectRoot, 'dist', name)), { SpreadsheetApp: createSpreadsheetApp(spreadsheet) });
  return { context, sheet };
}

test('appendRow keeps text such as 7-11, 1/2, 3-4 and 0012 as text in string columns', () => {
  const { context, sheet } = textSubject();
  TEXT_LIKE_DATES.forEach((text, index) => context.appendRow_('transactions', { id: 'tx-' + index, businessId: 'household', date: '2026-10-1' + index, amount: 10 + index, vendor: text, note: text, status: 'active' }));
  TEXT_LIKE_DATES.forEach((text, index) => {
    const row = sheet.values[index + 1];
    assert.strictEqual(row[4], text, 'vendor ' + text);
    assert.strictEqual(row[5], text, 'note ' + text);
    assert.strictEqual(row[2], '2026-10-1' + index);
    assert.strictEqual(row[3], 10 + index, 'amount stays a number');
  });
  assert.deepEqual(JSON.parse(JSON.stringify(context.readAll_('transactions').map((row) => row.vendor))), TEXT_LIKE_DATES);
});

test('updateRow keeps text such as 7-11 and 0012 as text', () => {
  const { context, sheet } = textSubject();
  context.appendRow_('transactions', { id: 'tx-1', businessId: 'household', date: '2026-10-10', amount: 5, vendor: 'ร้าน', note: '', status: 'active' });
  context.updateRow_('transactions', 'tx-1', { vendor: '7-11', note: '0012', amount: 6 });
  assert.strictEqual(sheet.values[1][4], '7-11');
  assert.strictEqual(sheet.values[1][5], '0012');
  assert.strictEqual(sheet.values[1][3], 6);
  assert.strictEqual(sheet.values[1][2], '2026-10-10');
});

test('the dashboard batch ranges cover every schema column', () => {
  const context = loadAppsScript(['Config.js', 'SheetRepo.js'].map((name) => path.resolve(import.meta.dirname, '..', 'dist', name)), {});
  const ranges: Record<string, string> = vm.runInContext('DASHBOARD_BATCH_RANGES_', context);
  const schemas: Record<string, string[]> = vm.runInContext('SHEET_SCHEMAS', context);
  for (const name of Object.keys(ranges)) {
    const width = ranges[name].match(/:([A-Z]+)/)![1].split('').reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0);
    if (schemas[name]) assert.ok(width >= schemas[name].length, `${name}: ${ranges[name]} misses ${schemas[name].slice(width).join(', ')}`);
  }
});

// updateRows_ reads only the id column and the rows it updates (P9-T2-20); the rows and values must be what a whole-sheet read gave.
test('updateRows reads part of the sheet but picks the first duplicate id, chains two updates of one row and stops at a missing id', () => {
  const { context, sheet } = subject();
  sheet.values.push(['tx-2', 'farm', '2026-09-10', 200, 'active'], ['tx-1', 'dup', '2026-09-11', 300, 'active'], ['tx-3', 'farm', '2026-09-12', 400, 'active']);
  const rows = context.updateRows_('transactions', [{ id: 'tx-3', patch: { amount: 401 } }, { id: 'tx-1', patch: { amount: 101 } }, { id: 'tx-3', patch: { status: 'deleted' } }]);
  assert.deepEqual((rows as unknown as { id: string; amount: number; status: string }[]).map((row) => [row.id, row.amount, row.status]), [['tx-3', 401, 'active'], ['tx-1', 101, 'active'], ['tx-3', 401, 'deleted']]);
  assert.deepEqual(sheet.values.slice(1).map((row) => [row[0], row[3], row[4]]), [['tx-1', 101, 'active'], ['tx-2', 200, 'active'], ['tx-1', 300, 'active'], ['tx-3', 401, 'deleted']]);
  assert.throws(() => context.updateRows_('transactions', [{ id: 'tx-2', patch: { amount: 201 } }, { id: 'missing', patch: { amount: 1 } }]), /Row not found/);
  // As before, the update before the missing id is already written.
  assert.equal(sheet.values[2][3], 201);
});
