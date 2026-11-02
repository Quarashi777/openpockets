const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { loadAppsScript } = require('./helpers/apps-script-env');
const { FakeSpreadsheet, createSpreadsheetApp } = require('./helpers/fake-spreadsheet');

const projectRoot = path.resolve(__dirname, '..');


function loadSubject(email = 'owner@example.com') {
  const spreadsheet = new FakeSpreadsheet();
  const files = ['Config.gs', 'MasterService.gs', 'GeneralSettings.gs', 'AiProviders.gs', 'AiProviderAnthropic.gs', 'AiProviderGemini.gs', 'AiProviderOpenAiCompat.gs']
    .map((name) => path.join(projectRoot, 'src', name))
    .filter((file) => fs.existsSync(file));
  const context = loadAppsScript(files, {
    SpreadsheetApp: createSpreadsheetApp(spreadsheet),
    Session: { getActiveUser: () => ({ getEmail: () => email }) },
    Utilities: { formatDate: () => '2026-09-10T12:00:00+07:00' }
  });
  return { context, spreadsheet };
}

test('initializeSheets creates all schema and seed data once', () => {
  const { context, spreadsheet } = loadSubject();

  assert.equal(typeof context.initializeSheets_, 'function');
  context.initializeSheets_();
  const firstSnapshot = JSON.stringify(spreadsheet.sheets.map((sheet) => [sheet.name, sheet.values]));
  context.initializeSheets_();

  assert.deepEqual(spreadsheet.sheets.map((sheet) => sheet.name), ['transactions', 'businesses', 'categories', 'users', 'settings', 'receipt_items', 'receipts']);
  assert.equal(JSON.stringify(spreadsheet.sheets.map((sheet) => [sheet.name, sheet.values])), firstSnapshot);
  assert.equal(spreadsheet.getSheetByName('businesses').values.length, 2);
  assert.equal(spreadsheet.getSheetByName('categories').values.length, 12);
  assert.deepEqual(spreadsheet.getSheetByName('users').values[1].slice(0, 4), ['owner@example.com', 'owner@example.com', 'owner', true]);
  assert.deepEqual(spreadsheet.getSheetByName('settings').values.slice(1), [
    ['currency', 'THB'], ['timezone', 'Asia/Bangkok'], ['drive_root_folder_id', ''],
    ['ai_provider', 'anthropic'], ['ai_model', 'claude-sonnet-5'], ['ai_effort', 'low'], ['ai_thinking', 'adaptive'], ['week_start', 'monday']
  ]);
});

test('initializeSheets rejects an unavailable owner email without creating sheets', () => {
  const { context, spreadsheet } = loadSubject('');

  assert.equal(typeof context.initializeSheets_, 'function');
  assert.throws(() => context.initializeSheets_(), /Unable to identify active user/);
  assert.equal(spreadsheet.sheets.length, 0);
});
