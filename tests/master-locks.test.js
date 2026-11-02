const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { loadAppsScript } = require('./helpers/apps-script-env');
const { FakeSpreadsheet, createSpreadsheetApp } = require('./helpers/fake-spreadsheet');

for (const [name, payload, sheet, id, expected] of [
  ['archiveBusiness', { id: 'household' }, 'businesses', 'household', { active: false }],
  ['updateCategory', { id: 'hh_food', patch: { nameTh: 'ใหม่' } }, 'categories', 'hh_food', { nameTh: 'ใหม่' }],
  ['archiveCategory', { id: 'hh_food' }, 'categories', 'hh_food', { active: false }]
]) {
  test(`${name} serializes its read-modify-write with other app writes`, () => {
    let held = false;
    const context = loadAppsScript(['Config.gs', 'SheetRepo.gs', 'ApiResponse.gs', 'AuthService.gs', 'MasterService.gs', 'GeneralSettings.gs', 'AiProviders.gs', 'AiProviderAnthropic.gs', 'AiProviderGemini.gs', 'AiProviderOpenAiCompat.gs', 'ReceiptService.gs'].map(file => path.resolve(__dirname, '../src', file)), {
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

function lockedSubject(properties) {
  const state = { held: false };
  const context = loadAppsScript(['Config.gs', 'SheetRepo.gs', 'ApiResponse.gs', 'AuthService.gs', 'MasterService.gs', 'GeneralSettings.gs', 'AiProviders.gs', 'AiProviderAnthropic.gs', 'AiProviderGemini.gs', 'AiProviderOpenAiCompat.gs', 'ReceiptService.gs'].map(file => path.resolve(__dirname, '../src', file)), {
    SpreadsheetApp: createSpreadsheetApp(new FakeSpreadsheet()),
    Session: { getActiveUser: () => ({ getEmail: () => 'owner@example.com' }) },
    Utilities: { formatDate: () => '2026-09-15' },
    LockService: { getScriptLock: () => ({ waitLock() { state.held = true; }, releaseLock() { state.held = false; } }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (name) => properties[name] || null, setProperty: (name, value) => { if (!state.held) throw new Error('unlocked key write'); properties[name] = value; } }) },
    console: { log() {}, error() {} }
  });
  context.initializeSheets_();
  for (const name of ['updateRow_', 'appendRow_']) {
    const write = context[name];
    context[name] = (...args) => { if (!state.held) throw new Error('unlocked write'); return write(...args); };
  }
  return { context, state };
}

test('updateAiSettings writes the AI settings inside the lock', () => {
  const { context, state } = lockedSubject({});
  context.aiValidatedConfig_ = () => ({ provider: 'anthropic', model: 'claude-sonnet-5-5', effort: 'low', thinking: 'adaptive', baseUrl: '' });
  context.aiConnectionTest_ = () => ({ ok: true });
  assert.equal(context.updateAiSettings({ provider: 'anthropic', model: 'claude-sonnet-5-5', effort: 'low' }).ok, true);
  assert.equal(context.findById_('settings', 'ai_model').value, 'claude-sonnet-5-5');
  assert.equal(context.findById_('settings', 'ai_effort').value, 'low');
  assert.equal(state.held, false);
});

test('registerAiKey stores the key and the custom URL inside the lock', () => {
  const properties = {};
  const { context, state } = lockedSubject(properties);
  context.aiListModels_ = () => [];
  assert.equal(context.registerAiKey({ provider: 'custom', key: 'proxy-key-AAAA', baseUrl: 'https://llm.example.com/v1' }).ok, true);
  assert.equal(properties.CUSTOM_AI_API_KEY, 'proxy-key-AAAA');
  assert.equal(context.findById_('settings', 'ai_custom_base_url').value, 'https://llm.example.com/v1');
  assert.equal(state.held, false);
});
