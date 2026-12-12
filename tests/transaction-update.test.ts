import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { loadAppsScript } from './helpers/apps-script-env.ts';
import { FakeSpreadsheet, createSpreadsheetApp } from './helpers/fake-spreadsheet.ts';
const src = (name: string) => path.resolve(import.meta.dirname, '..', 'dist', name);

function subject() {
  const spreadsheet = new FakeSpreadsheet();
  let email = 'owner@example.com';
  let clock = 0;
  const context = loadAppsScript(['Config.js', 'SheetRepo.js', 'ApiResponse.js', 'AuthService.js', 'MasterService.js', 'SavingsService.js', 'GeneralSettings.js', 'AiProviders.js', 'AiProviderAnthropic.js', 'AiProviderGemini.js', 'AiProviderOpenAiCompat.js', 'ReceiptCalculation.js', 'TransactionService.js'].map(src), {
    SpreadsheetApp: createSpreadsheetApp(spreadsheet), Session: { getActiveUser: () => ({ getEmail: () => email }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    Utilities: { getUuid: () => `id-${clock}`, formatDate: (_d: Date, _z: string, f: string) => f === 'yyyy-MM-dd' ? '2026-09-10' : `time-${++clock}` }
  });
  context.initializeSheets_();
  spreadsheet.getSheetByName('users')!.values.push(['member@example.com', 'Member', 'member', true, 'now']);
  const create = (requestId: string) => context.createTransaction({ requestId, businessId: 'household', type: 'expense', date: '2026-09-10', amount: 100, categoryId: 'hh_food', inputMethod: 'manual' });
  const owner = (create('123e4567-e89b-42d3-a456-426614174001') as ApiSuccess<SavedTransaction>).data.id;
  email = 'member@example.com';
  const member = (create('123e4567-e89b-42d3-a456-426614174002') as ApiSuccess<SavedTransaction>).data.id;
  return { context, setEmail: (value: string) => { email = value; }, owner, member };
}

test('updateTransaction lets a member update their row without changing creation audit fields', () => {
  const { context, member } = subject();
  assert.equal(typeof context.updateTransaction, 'function');
  const before = context.findById_('transactions', member);
  const result = context.updateTransaction(member, { amount: 150, note: 'changed', expectedUpdatedAt: before!.updatedAt });
  const after = context.findById_('transactions', member);
  assert.equal(result.ok, true);
  assert.equal(after!.amount, 150);
  assert.equal(after!.createdBy, before!.createdBy);
  assert.equal(after!.createdAt, before!.createdAt);
  assert.notEqual(after!.updatedAt, before!.updatedAt);
});

test('updateTransaction replaces active receipt items and keeps allocations equal to payment total', () => {
  const { context, setEmail, member } = subject(); setEmail('owner@example.com');
  context.appendRow_('receipt_items', { id: 'old-item', transactionId: member, lineNo: 1, name: 'Old', categoryId: 'hh_food', finalAmountSatang: 10000, allocatedAdjustmentSatang: 0, allocatedAmountSatang: 10000, status: 'active', updatedAt: 'old' });
  context.updateRow_('transactions', member, { inputMethod: 'photo', hasLineItems: true, commitState: 'committed' });
  const current = context.findById_('transactions', member);
  const result = context.updateTransaction(member, { amount: 110, expectedUpdatedAt: current!.updatedAt, receiptSummary: { paymentTotalSatang: 11000, receiptDiscountSatang: 0, receiptTaxSatang: 0, receiptTaxMode: 'none', roundingSatang: 0 }, items: ([
    { name: 'Food', quantity: 1, unitPriceSatang: 6000, baseAmountSatang: 6000, discountSatang: 0, taxSatang: 0, taxMode: 'none', categoryId: 'hh_food', finalAmountSatang: 6000, source: 'manual' },
    { name: 'Goods', quantity: 1, unitPriceSatang: 5000, baseAmountSatang: 5000, discountSatang: 0, taxSatang: 0, taxMode: 'none', categoryId: 'hh_household', finalAmountSatang: 5000, source: 'manual' }
    // No businessId on the lines: the server takes the transaction's (TransactionService.ts).
  ] as ReceiptLineItem[]) });
  assert.equal(result.ok, true);
  assert.equal(context.findById_('receipt_items', 'old-item')!.status, 'deleted');
  const active = context.readAll_('receipt_items').filter((item) => item.transactionId === member && item.status === 'active');
  assert.equal(active.length, 2);
  assert.equal(active.reduce((sum, item) => sum + Number(item.allocatedAmountSatang), 0), 11000);
});

test('updateTransaction rejects another member row and stale writes', () => {
  const { context, owner, member } = subject();
  const unauthorized = context.updateTransaction(owner, { amount: 2, expectedUpdatedAt: context.findById_('transactions', owner)!.updatedAt });
  assert.equal((unauthorized as ApiFailure).error.code, 'UNAUTHORIZED');
  const stale = context.updateTransaction(member, { amount: 2, expectedUpdatedAt: 'old' });
  assert.deepEqual(JSON.parse(JSON.stringify(stale)), { ok: false, error: { code: 'CONFLICT', message: 'ข้อมูลมีการเปลี่ยนแปลง กรุณาโหลดใหม่' } });
});

test('updateTransaction lets owner edit member rows and rejects protected fields', () => {
  const { context, setEmail, member } = subject();
  setEmail('owner@example.com');
  const current = context.findById_('transactions', member);
  assert.equal(context.updateTransaction(member, { vendor: 'new', expectedUpdatedAt: current!.updatedAt }).ok, true);
  // createdBy is not a TransactionPatch field: the test sends it anyway.
  const protectedResult = context.updateTransaction(member, { createdBy: 'hacker@example.com', expectedUpdatedAt: context.findById_('transactions', member)!.updatedAt } as TransactionPatch);
  assert.equal((protectedResult as ApiFailure).error.code, 'VALIDATION_ERROR');
});

test('updateTransaction writes every editable field of a manual row, including its business', () => {
  const { context, setEmail, owner } = subject(); setEmail('owner@example.com');
  context.appendRow_('businesses', { id: 'workshop', nameTh: 'Workshop', nameEn: 'Workshop', active: true, sortOrder: 2, driveFolderId: '', createdAt: 'now' });
  context.appendRow_('categories', { id: 'ws_materials', businessId: 'workshop', type: 'expense', nameTh: 'Materials', nameEn: 'Materials', keywords: '', sortOrder: 1, active: true });
  const before = context.findById_('transactions', owner);
  const result = context.updateTransaction(owner, { businessId: 'workshop', type: 'expense', date: '2026-09-09', amount: 250, categoryId: 'ws_materials', vendor: 'Shop', note: 'moved', paymentMethod: 'cash', expectedUpdatedAt: before!.updatedAt });
  assert.equal(result.ok, true, JSON.stringify(result));
  const after = context.findById_('transactions', owner)!;
  assert.deepEqual([after.businessId, after.date, after.amount, after.categoryId, after.vendor, after.note, after.paymentMethod], ['workshop', '2026-09-09', 250, 'ws_materials', 'Shop', 'moved', 'cash']);
});
