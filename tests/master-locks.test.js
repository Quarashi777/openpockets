const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { loadAppsScript } = require('./helpers/apps-script-env');
const { FakeSpreadsheet, createSpreadsheetApp } = require('./helpers/fake-spreadsheet');

for (const [name, payload, sheet, id, expected] of [
  ['archiveBusiness', { id: 'household' }, 'businesses', 'household', { active: false }],
  ['updateCategory', { id: 'hh_food', patch: { nameTh: 'ใหม่' } }, 'categories', 'hh_food', { nameTh: 'ใหม่' }],
  ['archiveCategory', { id: 'hh_food' }, 'categories', 'hh_food', { active: false }],
  ['updateAnthropicSettings', { model: 'claude-sonnet-5', effort: 'medium' }, 'settings', 'anthropic_effort', { value: 'medium' }]
]) {
  test(`${name} serializes its read-modify-write with other app writes`, () => {
    let held = false;
    const context = loadAppsScript(['Config.gs', 'SheetRepo.gs', 'ApiResponse.gs', 'AuthService.gs', 'MasterService.gs', 'ReceiptService.gs'].map(file => path.resolve(__dirname, '../src', file)), {
      SpreadsheetApp: createSpreadsheetApp(new FakeSpreadsheet()),
      Session: { getActiveUser: () => ({ getEmail: () => 'owner@example.com' }) },
      Utilities: { formatDate: () => '2026-09-15' },
      LockService: { getScriptLock: () => ({ waitLock() { held = true; }, releaseLock() { held = false; } }) },
      PropertiesService: { getScriptProperties: () => ({ getProperty: () => 'test-only-key' }) },
      UrlFetchApp: { fetch: () => ({ getResponseCode: () => 200, getContentText: () => '{"content":[{"type":"text","text":"OK"}]}' }) },
      console: { log() {}, error() {} }
    });
    context.initializeSheets_();
    const update = context.updateRow_;
    context.updateRow_ = (...args) => { if (!held) throw new Error('unlocked write'); return update(...args); };
    assert.equal(context[name](payload).ok, true);
    for (const [key, value] of Object.entries(expected)) assert.equal(context.findById_(sheet, id)[key], value);
    assert.equal(held, false);
  });
}
