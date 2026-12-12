import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { loadAppsScript } from './helpers/apps-script-env.ts';
import { FakeSpreadsheet, createSpreadsheetApp } from './helpers/fake-spreadsheet.ts';

for (const [name, payload, sheet, id, expected] of [
  ['archiveBusiness', { id: 'household' }, 'businesses', 'household', { active: false }],
  ['updateCategory', { id: 'hh_food', patch: { nameTh: 'ใหม่' } }, 'categories', 'hh_food', { nameTh: 'ใหม่' }],
  ['archiveCategory', { id: 'hh_food' }, 'categories', 'hh_food', { active: false }]
] as [keyof ClientApi, object, SheetName, string, object][]) {
  test(`${name} serializes its read-modify-write with other app writes`, () => {
    let held = false;
    const context = loadAppsScript(['Config.js', 'SheetRepo.js', 'ApiResponse.js', 'AuthService.js', 'MasterService.js', 'SavingsService.js', 'GeneralSettings.js', 'AiProviders.js', 'AiProviderAnthropic.js', 'AiProviderGemini.js', 'AiProviderOpenAiCompat.js', 'ReceiptService.js'].map(file => path.resolve(import.meta.dirname, '../dist', file)), {
      SpreadsheetApp: createSpreadsheetApp(new FakeSpreadsheet()),
      Session: { getActiveUser: () => ({ getEmail: () => 'owner@example.com' }) },
      Utilities: { formatDate: () => '2026-09-15' },
      LockService: { getScriptLock: () => ({ waitLock() { held = true; }, releaseLock() { held = false; } }) },
      PropertiesService: { getScriptProperties: () => ({ getProperty: (key: string) => key === 'DATA_SPREADSHEET_ID' ? null : 'test-only-key' }) },
      UrlFetchApp: { fetch: () => ({ getResponseCode: () => 200, getContentText: () => '{"content":[{"type":"text","text":"OK"}]}' }) },
      console: { log() {}, error() {} }
    });
    context.initializeSheets_();
    const update = context.updateRow_;
    context.updateRow_ = (...args) => { if (!held) throw new Error('unlocked write'); return update(...args); };
    assert.equal((context[name] as (payload: object) => ApiResponse<unknown>)(payload).ok, true);
    for (const [key, value] of Object.entries(expected)) assert.equal(context.findById_(sheet, id)![key as keyof SheetRowMap[SheetName]], value);
    assert.equal(held, false);
  });
}

function lockedSubject(properties: Record<string, string>) {
  const state = { held: false };
  const context = loadAppsScript(['Config.js', 'SheetRepo.js', 'ApiResponse.js', 'AuthService.js', 'MasterService.js', 'GeneralSettings.js', 'AiProviders.js', 'AiProviderAnthropic.js', 'AiProviderGemini.js', 'AiProviderOpenAiCompat.js', 'ReceiptService.js'].map(file => path.resolve(import.meta.dirname, '../dist', file)), {
    SpreadsheetApp: createSpreadsheetApp(new FakeSpreadsheet()),
    Session: { getActiveUser: () => ({ getEmail: () => 'owner@example.com' }) },
    Utilities: { formatDate: () => '2026-09-15' },
    LockService: { getScriptLock: () => ({ waitLock() { state.held = true; }, releaseLock() { state.held = false; } }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (name: string) => properties[name] || null, setProperty: (name: string, value: string) => { if (!state.held) throw new Error('unlocked key write'); properties[name] = value; } }) },
    console: { log() {}, error() {} }
  });
  context.initializeSheets_();
  // Every sheet write checks that the lock is held; the writers are replaced, so their signature is loosened here.
  // Cast: a test double that implements only what this test calls.
  const writers = context as unknown as Record<string, (...args: unknown[]) => unknown>;
  for (const name of ['updateRow_', 'appendRow_']) {
    const write = writers[name];
    writers[name] = (...args: unknown[]) => { if (!state.held) throw new Error('unlocked write'); return write(...args); };
  }
  return { context, state };
}

test('updateAiSettings writes the AI settings inside the lock', () => {
  const { context, state } = lockedSubject({});
  context.aiValidatedConfig_ = () => ({ provider: 'anthropic', model: 'claude-sonnet-5-5', effort: 'low', thinking: 'adaptive', baseUrl: '' });
  // The connection test result is not read by updateAiSettings beyond being returned.
  // Cast: a partial fixture with only the fields this test reads.
  context.aiConnectionTest_ = () => ({ ok: true }) as unknown as AiConnectionTest;
  assert.equal(context.updateAiSettings({ provider: 'anthropic', model: 'claude-sonnet-5-5', effort: 'low' }).ok, true);
  assert.equal(context.findById_('settings', 'ai_model')!.value, 'claude-sonnet-5-5');
  assert.equal(context.findById_('settings', 'ai_effort')!.value, 'low');
  assert.equal(state.held, false);
});

test('registerAiKey stores the key and the custom URL inside the lock', () => {
  const properties: Record<string, string> = {};
  const { context, state } = lockedSubject(properties);
  context.aiListModels_ = () => [];
  assert.equal(context.registerAiKey({ provider: 'custom', key: 'proxy-key-AAAA', baseUrl: 'https://llm.example.com/v1' }).ok, true);
  assert.equal(properties.CUSTOM_AI_API_KEY, 'proxy-key-AAAA');
  assert.equal(context.findById_('settings', 'ai_custom_base_url')!.value, 'https://llm.example.com/v1');
  assert.equal(state.held, false);
});
