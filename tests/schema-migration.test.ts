import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { loadAppsScript } from './helpers/apps-script-env.ts';
import { FakeSpreadsheet, createSpreadsheetApp } from './helpers/fake-spreadsheet.ts';

const projectRoot = path.resolve(import.meta.dirname, '..');

function loadSubject(spreadsheet: FakeSpreadsheet) {
  return loadAppsScript(['Config.js', 'SheetRepo.js', 'MasterService.js', 'SavingsService.js', 'GeneralSettings.js', 'AiProviders.js', 'AiProviderAnthropic.js', 'AiProviderGemini.js', 'AiProviderOpenAiCompat.js'].map((name) => path.join(projectRoot, 'dist', name)), {
    SpreadsheetApp: createSpreadsheetApp(spreadsheet),
    Session: { getActiveUser: () => ({ getEmail: () => 'owner@example.com' }) },
    Utilities: { formatDate: () => '2026-09-13T12:00:00+07:00' }
  });
}

test('ensureSchema appends only missing transaction columns and preserves existing data', () => {
  const spreadsheet = new FakeSpreadsheet();
  ['transactions', 'businesses', 'categories', 'users', 'settings'].forEach((name) => spreadsheet.insertSheet(name));
  const transaction = spreadsheet.getSheetByName('transactions')!;
  transaction.values = [['id', 'business_id', 'amount'], ['existing-id', 'workshop', 3189]];
  const before = JSON.stringify(transaction.values[1]);
  const context = loadSubject(spreadsheet);

  context.ensureSchema_();
  context.ensureSchema_();

  assert.equal(JSON.stringify(transaction!.values[1].slice(0, 3)), before);
  assert.deepEqual(transaction!.values[0].slice(0, 3), ['id', 'business_id', 'amount']);
  assert.equal(new Set(transaction!.values[0]).size, transaction!.values[0].length);
  assert.equal(spreadsheet.getSheets().filter((sheet) => sheet.name === 'receipt_items').length, 1);
  assert.equal(spreadsheet.getSheets().filter((sheet) => sheet.name === 'receipts').length, 1);
  assert.ok(transaction!.values[0].includes('receipt_id'));
  assert.ok(spreadsheet.getSheetByName('receipt_items')!.values[0].includes('business_id'));
  assert.ok(spreadsheet.getSheetByName('receipt_items')!.values[0].includes('receipt_id'));
});

test('ensureSchema creates the receipt item schema without recreating Sheet1', () => {
  const spreadsheet = new FakeSpreadsheet();
  ['transactions', 'businesses', 'categories', 'users', 'settings'].forEach((name) => {
    spreadsheet.insertSheet(name).values = [[name === 'transactions' ? 'id' : 'key']];
  });
  const context = loadSubject(spreadsheet);

  context.ensureSchema_();

  assert.equal(spreadsheet.getSheetByName('Sheet1'), null);
  assert.deepEqual(spreadsheet.getSheetByName('receipt_items')!.values[0], [
    'id', 'transaction_id', 'line_no', 'name', 'quantity', 'unit_price_satang',
    'base_amount_satang', 'discount_satang', 'tax_satang', 'tax_mode', 'category_id',
    'final_amount_satang', 'allocated_adjustment_satang', 'allocated_amount_satang',
    'source', 'status', 'created_at', 'updated_at', 'receipt_id', 'business_id',
    'line_kind', 'order_discount_eligible', 'order_discount_allocated_satang', 'shipping_eligible'
  ]);
  assert.deepEqual(spreadsheet.getSheetByName('receipts')!.values[0].slice(-6), [
    'shipping_fee_satang', 'shipping_discount_satang', 'coupon_scope',
    'payment_status', 'receipt_tax_scope', 'shipping_allocation_json'
  ]);
  assert.deepEqual(spreadsheet.getSheets().map((sheet) => sheet.name),
    ['transactions', 'businesses', 'categories', 'users', 'settings', 'receipt_items', 'receipts', 'savings']);
});

test('ensureSchema appends receipt shipping columns once and preserves legacy rows', () => {
  const spreadsheet = new FakeSpreadsheet();
  ['transactions', 'businesses', 'categories', 'users', 'settings', 'receipt_items', 'receipts']
    .forEach((name) => spreadsheet.insertSheet(name));
  const receiptItems = spreadsheet.getSheetByName('receipt_items')!;
  const receipts = spreadsheet.getSheetByName('receipts')!;
  receiptItems.values = [['id', 'name', 'allocated_amount_satang'], ['item-1', 'Shop', 24200]];
  receipts.values = [['id', 'payment_total_satang'], ['receipt-1', 28100]];
  const context = loadSubject(spreadsheet);

  context.ensureSchema_();
  context.ensureSchema_();

  assert.deepEqual(receiptItems.values[1].slice(0, 3), ['item-1', 'Shop', 24200]);
  assert.deepEqual(receipts.values[1].slice(0, 2), ['receipt-1', 28100]);
  assert.equal(new Set(receiptItems.values[0]).size, receiptItems.values[0].length);
  assert.equal(new Set(receipts.values[0]).size, receipts.values[0].length);
  assert.deepEqual(receiptItems.values[0].slice(-4), [
    'line_kind', 'order_discount_eligible', 'order_discount_allocated_satang', 'shipping_eligible'
  ]);
  assert.deepEqual(receipts!.values[0].slice(-6), [
    'shipping_fee_satang', 'shipping_discount_satang', 'coupon_scope',
    'payment_status', 'receipt_tax_scope', 'shipping_allocation_json'
  ]);
});

test('ensureSchema migrates legacy anthropic settings to ai settings without replacing configured model', () => {
  const spreadsheet = new FakeSpreadsheet();
  ['transactions', 'businesses', 'categories', 'users', 'settings'].forEach((name) => spreadsheet.insertSheet(name));
  spreadsheet.getSheetByName('settings')!.values = [['key', 'value'], ['anthropic_model', 'claude-sonnet-4-6']];
  const context = loadSubject(spreadsheet);
  context.ensureSchema_();
  assert.deepEqual(spreadsheet.getSheetByName('settings')!.values.slice(1), [['anthropic_model', 'claude-sonnet-4-6'], ['anthropic_effort', 'low'], ['ai_provider', 'anthropic'], ['ai_model', 'claude-sonnet-4-6'], ['ai_effort', 'low'], ['ai_thinking', 'adaptive']]);
  context.ensureSchema_();
  assert.equal(spreadsheet.getSheetByName('settings')!.values.length, 7);
});
