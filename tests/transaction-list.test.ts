import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { loadAppsScript } from './helpers/apps-script-env.ts';
import { addWorkshop } from './helpers/workshop.ts';
import { FakeSpreadsheet, createSpreadsheetApp, createSheetsService } from './helpers/fake-spreadsheet.ts';
import fs from 'node:fs';
import vm from 'node:vm';

const src = (name: string) => path.resolve(import.meta.dirname, '..', 'dist', name);

function subject() {
  const spreadsheet = new FakeSpreadsheet();
  const sheetsCalls: string[][] = [];
  let email = 'owner@example.com';
  const context = loadAppsScript(['Config.js', 'SheetRepo.js', 'ApiResponse.js', 'AuthService.js', 'MasterService.js', 'SavingsService.js', 'GeneralSettings.js', 'AiProviders.js', 'AiProviderAnthropic.js', 'AiProviderGemini.js', 'AiProviderOpenAiCompat.js', 'TransactionService.js']
    .map(src).filter(fs.existsSync), {
    SpreadsheetApp: createSpreadsheetApp(spreadsheet),
    Session: { getActiveUser: () => ({ getEmail: (): string => email }) },
    Utilities: { formatDate: () => '2026-09-10T12:00:00+07:00' },
    Sheets: createSheetsService(spreadsheet, sheetsCalls)
  });
  (context as typeof context & { sheetsCalls: string[][] }).sheetsCalls = sheetsCalls;
  context.initializeSheets_();
  addWorkshop(context);
  spreadsheet.getSheetByName('users')!.values.push(['member@example.com', 'สมาชิก', 'member', true, 'now']);
  spreadsheet.getSheetByName('businesses')!.values.push(['old_shop', 'ร้านเก่า', 'Old Shop', false, 3, '', 'now']);
  spreadsheet.getSheetByName('categories')!.values.push(['old_other', 'old_shop', 'expense', 'อื่นๆ', 'Other', '', 1, false]);
  const headers = spreadsheet.getSheetByName('transactions')!.values[0];
  const make = (values: Record<string, CellValue>) => headers.map((header) => values[header as string] ?? '');
  spreadsheet.getSheetByName('transactions')!.values.push(
    make({ id: 't1', business_id: 'household', type: 'income', date: '2026-09-01', amount: 1000, category_id: 'hh_salary', vendor: 'A', input_method: 'manual', created_by: 'owner@example.com', created_at: '2026-09-01T10:00:00+07:00', updated_at: 'u1', status: 'active', request_id: 'r1' }),
    make({ id: 't2', business_id: 'workshop', type: 'expense', date: '2026-09-10', amount: 250, category_id: 'ws_materials', vendor: 'B', input_method: 'manual', created_by: 'member@example.com', created_at: '2026-09-10T10:00:00+07:00', updated_at: 'u2', status: 'active', request_id: 'r2' }),
    make({ id: 't3', business_id: 'old_shop', type: 'expense', date: '2026-09-05', amount: 100, category_id: 'old_other', input_method: 'manual', created_by: 'owner@example.com', created_at: 'x', updated_at: 'u3', status: 'active', request_id: 'r3' }),
    make({ id: 't4', business_id: 'household', type: 'expense', date: '2026-09-03', amount: 999, category_id: 'hh_food', input_method: 'manual', created_by: 'owner@example.com', created_at: 'x', updated_at: 'u4', status: 'deleted', request_id: 'r4' })
  );
  const itemHeaders = spreadsheet.getSheetByName('receipt_items')!.values[0];
  const makeItem = (values: Record<string, CellValue>) => itemHeaders.map((header) => values[header as string] ?? '');
  spreadsheet.getSheetByName('receipt_items')!.values.push(
    makeItem({ id: 'i1', transaction_id: 't2', line_no: 1, name: 'วัตถุดิบ', status: 'active', line_kind: 'product' }),
    makeItem({ id: 'i2', transaction_id: 't2', line_no: 2, name: 'วัสดุเสริม', status: 'active', line_kind: 'product' }),
    makeItem({ id: 'i3', transaction_id: 't2', line_no: 3, name: 'ค่าจัดส่ง', status: 'active', line_kind: 'shipping' }),
    makeItem({ id: 'i4', transaction_id: 't2', line_no: 4, name: 'สินค้าเก่า', status: 'deleted', line_kind: 'product' })
  );
  return context as typeof context & { sheetsCalls: string[][] };
}

test('listTransactions filters active rows before summary and paging', () => {
  const context = subject();
  assert.equal(typeof context.listTransactions, 'function');
  const result: ApiResponse<TransactionList> = JSON.parse(JSON.stringify(context.listTransactions({ businessId: 'ALL', from: '2026-09-01', to: '2026-09-30', limit: 2, offset: 0 })));
  assert.equal(result.ok, true);
  assert.equal(result.data.total, 3);
  assert.deepEqual(result.data.summary, { income: 1000, expense: 350, net: 650 });
  assert.deepEqual(result.data.items.map((item) => item.id), ['t2', 't3']);
  assert.equal(result.data.items[0].businessNameTh, 'งานฝีมือ');
  assert.equal(result.data.items[0].productName, 'วัตถุดิบ, วัสดุเสริม');
  assert.equal(result.data.items[0].createdByName, 'สมาชิก');
  assert.equal(result.data.items[0].updatedAt, 'u2');
});

test('listTransactions applies business, type, category and inclusive date boundaries', () => {
  const result = subject().listTransactions({ businessId: 'household', from: '2026-09-01', to: '2026-09-01', type: 'income', categoryId: 'hh_salary' });
  assert.equal(result.ok, true);
  assert.deepEqual(result.data.items.map((item) => item.id), ['t1']);
});

test('listTransactions returns validation errors for malformed filters', () => {
  const result = subject().listTransactions({ businessId: 'ALL', from: 'bad', to: '2026-09-01' });
  assert.deepEqual(JSON.parse(JSON.stringify(result)), { ok: false, error: { code: 'VALIDATION_ERROR', message: 'วันที่ไม่ถูกต้อง' } });
});

test('listTransactions never returns a Date when Sheets turned a text cell such as "7-11" into a date', () => {
  const context = subject();
  const sheet = context.SpreadsheetApp.getActiveSpreadsheet().getSheetByName('transactions');
  sheet!.values[1][sheet!.values[0].indexOf('vendor')] = new Date(Date.UTC(2026, 6, 11));
  sheet!.dateDisplay = () => '7-11';
  const result = context.listTransactions({ businessId: 'ALL', from: '2026-09-01', to: '2026-09-30' });
  const illegal = (value: unknown): boolean => Object.prototype.toString.call(value) === '[object Date]' || (value !== null && typeof value === 'object' && Object.values(value).some(illegal));
  assert.equal(result.ok, true);
  assert.equal(illegal(result), false, 'response must be serializable by google.script.run');
  assert.equal(result.data.items.find((item) => item.id === 't1')!.vendor, '7-11');
});

test('getTransactionDetail never returns a Date for a vendor Sheets stored as a date', () => {
  const context = subject();
  const sheet = context.SpreadsheetApp.getActiveSpreadsheet().getSheetByName('transactions');
  sheet!.values[1][sheet!.values[0].indexOf('vendor')] = new Date(Date.UTC(2026, 6, 11));
  sheet!.dateDisplay = () => '7-11';
  const result = context.getTransactionDetail('t1');
  const illegal = (value: unknown): boolean => Object.prototype.toString.call(value) === '[object Date]' || (value !== null && typeof value === 'object' && Object.values(value).some(illegal));
  assert.equal(result.ok, true);
  assert.equal(illegal(result), false);
  assert.equal(result.data.transaction.vendor, '7-11');
});

// Reference copy of listTransactions before it moved to batchGet: reads every sheet separately with readAll_.
const LEGACY_LIST_TRANSACTIONS = `
function legacyListTransactions_(params) {
  return apiCall_(function () {
    requireUser_();
    params = params || {};
    if (!isValidDateString_(params.from) || !isValidDateString_(params.to) || params.from > params.to) {
      throw appError_('VALIDATION_ERROR', 'วันที่ไม่ถูกต้อง');
    }
    if (params.type && ['income', 'expense'].indexOf(params.type) === -1) {
      throw appError_('VALIDATION_ERROR', 'ประเภทไม่ถูกต้อง');
    }
    const businesses = readAll_('businesses');
    if (params.businessId !== 'ALL' && !businesses.some((business) => business.id === params.businessId)) {
      throw appError_('VALIDATION_ERROR', 'ไม่พบบัญชีนี้');
    }
    const categories = readAll_('categories');
    const users = readAll_('users');
    const productNamesByTransactionId = productNamesByTransactionId_(readAll_('receipt_items'));
    const committedReceipts = committedReceiptIds_();
    const filtered = readAll_('transactions').filter((transaction) =>
      transaction.status === 'active' &&
      transactionIsCommitted_(transaction, committedReceipts) &&
      transaction.date >= params.from && transaction.date <= params.to &&
      (params.businessId === 'ALL' || transaction.businessId === params.businessId) &&
      (!params.type || transaction.type === params.type) &&
      (!params.categoryId || transaction.categoryId === params.categoryId)
    ).sort((left, right) => right.date.localeCompare(left.date) || String(right.createdAt).localeCompare(String(left.createdAt)));
    const summary = filtered.reduce((result, transaction) => {
      result[transaction.type] += Number(transaction.amount);
      return result;
    }, { income: 0, expense: 0 });
    const offset = Math.max(0, Number(params.offset) || 0);
    const limit = Math.min(200, Math.max(1, Number(params.limit) || 50));
    return {
      items: filtered.slice(offset, offset + limit).map((transaction) => transactionForClient_(transaction, businesses, categories, users, productNamesByTransactionId)),
      total: filtered.length,
      summary: { income: summary.income, expense: summary.expense, net: summary.income - summary.expense }
    };
  });
}`;

function richSubject() {
  const context = subject();
  vm.runInContext(LEGACY_LIST_TRANSACTIONS, context);
  const businesses = ['household', 'workshop', 'old_shop'];
  const categoryOf: Record<string, string[]> = { household: ['hh_food', 'hh_salary'], workshop: ['ws_materials', 'ws_sales'], old_shop: ['old_other', 'old_other'] };
  for (let index = 0; index < 90; index += 1) {
    const businessId = businesses[index % 3];
    const type = index % 4 === 0 ? 'income' : 'expense';
    const day = 1 + (index % 28);
    context.appendRow_('transactions', {
      id: 'x' + String(index).padStart(3, '0'), businessId, type, date: '2026-09-' + String(day).padStart(2, '0'),
      amount: type === 'income' ? 1000 + index : 10 + index * 1.25, categoryId: categoryOf[businessId][type === 'income' ? 1 : 0],
      vendor: index % 7 === 0 ? '7-11' : 'ร้าน' + index, note: index % 5 === 0 ? '0012' : '', paymentMethod: 'cash', inputMethod: 'manual',
      createdBy: index % 2 ? 'owner@example.com' : 'member@example.com',
      createdAt: '2026-09-' + String(day).padStart(2, '0') + 'T' + String(10 + (index % 3)).padStart(2, '0') + ':00:00+07:00',
      updatedAt: 'u' + index, status: index % 11 === 0 ? 'deleted' : 'active', requestId: 'r' + index,
      commitState: index % 13 === 0 ? 'pending' : (index % 2 ? 'committed' : ''),
      receiptId: index % 9 === 0 ? 'rc-ok' : (index % 17 === 0 ? 'rc-pending' : (index % 19 === 0 ? 'rc-missing' : '')),
      // Stored as text, like a sheet from before the column was a checkbox.
      // Cast: the raw sheet cell value (text) that the code must accept where a boolean is typed.
      hasLineItems: (index % 9 === 0 ? 'TRUE' : '') as unknown as boolean, aiConfidence: index % 6 === 0 ? 0.8 : ''
    });
  }
  context.appendRow_('receipts', { id: 'rc-ok', status: 'active', commitState: 'committed' });
  context.appendRow_('receipts', { id: 'rc-pending', status: 'active', commitState: 'pending' });
  [['x000', 'วัตถุดิบ'], ['x009', 'วิตามิน'], ['x018', 'วัตถุดิบ'], ['x018', 'เกลือ']].forEach(([transactionId, name], index) => {
    context.appendRow_('receipt_items', { id: 'ri' + index, transactionId, lineNo: index + 1, name, status: 'active', lineKind: 'product' });
  });
  // LEGACY_LIST_TRANSACTIONS defines legacyListTransactions_ in the context.
  return context as typeof context & { legacyListTransactions_: ClientApi['listTransactions'] };
}

test('listTransactions returns exactly what the previous implementation returned, in the same order, for every filter combination', () => {
  const context = richSubject();
  const asJson = (value: unknown) => JSON.stringify(value);
  const combos: ListTransactionsParams[] = [];
  for (const businessId of ['ALL', 'household', 'workshop', 'old_shop', 'missing']) {
    for (const type of ['', 'income', 'expense', 'bad']) {
      for (const categoryId of ['', 'hh_food', 'ws_materials']) {
        for (const [from, to] of [['2026-09-01', '2026-09-30'], ['2026-09-05', '2026-09-05'], ['2026-09-10', '2026-09-03'], ['2026-08-01', '2026-08-31']]) {
          for (const [limit, offset] of [[undefined, undefined], [10, 0], [10, 25], [200, 0], [1, 3]]) combos.push({ businessId, type, categoryId, from, to, limit, offset } as ListTransactionsParams);
        }
      }
    }
  }
  let nonEmpty = 0;
  for (const params of combos) {
    const expected = context.legacyListTransactions_(params);
    const actual = context.listTransactions(params);
    assert.equal(asJson(actual), asJson(expected), asJson(params));
    if (actual.ok && actual.data.items.length) nonEmpty += 1;
  }
  assert.ok(nonEmpty > 100, 'the comparison must cover non-empty pages, got ' + nonEmpty);
});

test('listTransactions reads users and the five data sheets in one batchGet (users first) and no per-sheet getValues', () => {
  const context = richSubject();
  const spreadsheet = context.SpreadsheetApp.getActiveSpreadsheet();
  spreadsheet.getSheets().forEach((sheet) => { sheet.valueReads = 0; });
  context.sheetsCalls.length = 0;
  assert.equal(context.listTransactions({ businessId: 'ALL', from: '2026-09-01', to: '2026-09-30' }).ok, true);
  assert.equal(context.sheetsCalls.length, 1);
  assert.deepEqual(Array.from(context.sheetsCalls[0]), ["'users'!A1:E", "'businesses'!A1:G", "'categories'!A1:H", "'receipts'!A1:AA", "'transactions'!A1:AF", "'receipt_items'!A1:X"]);
  assert.equal(spreadsheet.getSheets().reduce((sum, sheet) => sum + (sheet.valueReads || 0), 0), 0);
});

const LIST_PARAMS: ListTransactionsParams = { businessId: 'ALL', from: '2026-09-01', to: '2026-09-30' };

test('listTransactions answers an unknown caller exactly as before and returns none of the data it read', () => {
  const context = richSubject();
  context.Session.getActiveUser = () => ({ getEmail: () => 'stranger@example.com' });
  const expected = context.legacyListTransactions_(LIST_PARAMS);
  context.sheetsCalls.length = 0;
  const result = context.listTransactions(LIST_PARAMS);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), { ok: false, error: { code: 'UNAUTHORIZED', message: 'ไม่มีสิทธิ์เข้าใช้งาน' } });
  assert.equal(JSON.stringify(result), JSON.stringify(expected));
  assert.equal(context.sheetsCalls.length, 1);
});

test('listTransactions answers an inactive user and a missing email exactly as before', () => {
  const context = richSubject();
  const users = context.SpreadsheetApp.getActiveSpreadsheet().getSheetByName('users');
  users!.values[users!.values.findIndex((row) => row[0] === 'member@example.com')][3] = false;
  for (const email of ['member@example.com', '']) {
    context.Session.getActiveUser = () => ({ getEmail: () => email });
    const result = context.listTransactions(LIST_PARAMS);
    assert.equal(JSON.stringify(result), JSON.stringify(context.legacyListTransactions_(LIST_PARAMS)));
    assert.equal((result as ApiFailure).error.code, 'UNAUTHORIZED');
  }
});

test('listTransactions answers an unauthorised caller with UNAUTHORIZED even when a data sheet is unreadable', () => {
  const context = richSubject();
  context.SpreadsheetApp.getActiveSpreadsheet().getSheetByName('transactions')!.values[0] = ['not valid header'];
  context.Session.getActiveUser = () => ({ getEmail: () => 'stranger@example.com' });
  assert.equal((context.listTransactions(LIST_PARAMS) as ApiFailure).error.code, 'UNAUTHORIZED');
  context.Session.getActiveUser = () => ({ getEmail: () => 'owner@example.com' });
  assert.equal((context.listTransactions(LIST_PARAMS) as ApiFailure).error.code, 'DATA_READ_FAILED');
});
