import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { loadAppsScript } from './helpers/apps-script-env.ts';
import type { AppServer } from './helpers/apps-script-env.ts';
import { FakeSpreadsheet, createSheetsService, createSpreadsheetApp } from './helpers/fake-spreadsheet.ts';

const SRC = path.resolve(import.meta.dirname, '../dist');
const FILES = ['Config.js', 'SheetRepo.js', 'ApiResponse.js', 'AuthService.js', 'MasterService.js', 'SavingsService.js', 'GeneralSettings.js', 'ReceiptCalculation.js', 'ReceiptService.js', 'AiProviders.js', 'AiProviderAnthropic.js', 'AiProviderGemini.js', 'AiProviderOpenAiCompat.js'];

function anthropicModel(id: string, overrides: object = {}) {
  return {
    id, display_name: id, created_at: '2026-01-01T00:00:00Z', lifecycle: 'active',
    capabilities: { image_input: { supported: true }, effort: { supported: true, low: { supported: true }, medium: { supported: true }, high: { supported: true }, max: { supported: true } }, thinking: { supported: true, types: { adaptive: { supported: true } } } },
    ...overrides
  };
}

interface SubjectOptions {
  noKey?: boolean;
  properties?: Record<string, string>;
  /** Replies to the model list requests, in order. */
  pages?: object[];
  onPut?: (key: string, value: string, seconds: number) => unknown;
  listStatus?: number;
  status?: number;
  reply?: object;
}
interface FetchRequest { method: string; headers: Record<string, string>; payload: string }
/** The context as the tests change it: currentEmail signs in someone else; compareSubject adds DriveApp and base64Encode. */
type Context = AppServer & {
  currentEmail?: string;
  Utilities: { formatDate(): string; base64Encode?: (bytes: number[]) => string };
  DriveApp?: { getFileById(id: string): object };
};

function subject(options: SubjectOptions = {}) {
  const requests: { url: string; request: FetchRequest }[] = [];
  const logs: unknown[] = [];
  const cache = new Map();
  let held = false;
  const properties: Record<string, string> = options.noKey ? {} : { ANTHROPIC_API_KEY: 'sk-ant-secret-test-key', ...(options.properties || {}) };
  const pages = options.pages || [{ data: [anthropicModel('claude-sonnet-5-5', { created_at: '2026-09-01T00:00:00Z' }), anthropicModel('claude-sonnet-5', { created_at: '2026-05-01T00:00:00Z' })], has_more: false, last_id: 'claude-sonnet-5' }];
  let page = 0;
  let context: Context;
  const spreadsheet = new FakeSpreadsheet();
  context = loadAppsScript(FILES.map((file) => path.join(SRC, file)), {
    SpreadsheetApp: createSpreadsheetApp(spreadsheet), Sheets: createSheetsService(spreadsheet),
    Session: { getActiveUser: () => ({ getEmail: () => context && context.currentEmail || 'owner@example.com' }) },
    Utilities: {
      formatDate: () => '2026-10-18',
      DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' },
      computeDigest: (_algorithm: string, value: string) => [...crypto.createHash('sha256').update(value).digest()].map((byte) => (byte > 127 ? byte - 256 : byte))
    },
    LockService: { getScriptLock: () => ({ waitLock() { held = true; }, releaseLock() { held = false; } }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (name: string) => (Object.prototype.hasOwnProperty.call(properties, name) ? properties[name] : null), setProperty: (name: string, value: string) => { if (!held) throw new Error('unlocked key write'); properties[name] = value; } }) },
    CacheService: { getScriptCache: () => ({ get: (key: string) => cache.get(key) || null, put: (key: string, value: string, seconds: number) => cache.set(key, value) && options.onPut && options.onPut(key, value, seconds) }) },
    UrlFetchApp: {
      fetch: (url: string, request: FetchRequest) => {
        requests.push({ url, request });
        if (request.method === 'get') return { getResponseCode: () => options.listStatus || 200, getContentText: () => JSON.stringify(pages[page++] || {}) };
        return { getResponseCode: () => options.status || 200, getContentText: () => JSON.stringify(options.reply || { model: 'm', content: [{ type: 'text', text: 'OK' }], usage: { input_tokens: 1 } }) };
      }
    },
    console: { log: (line: unknown) => logs.push(line), error: (line: unknown) => logs.push(line) }
  });
  context.initializeSheets_();
  const update = context.updateRow_;
  context.updateRow_ = (...args) => { if (!held) throw new Error('unlocked write'); return update(...args); };
  return { context, requests, logs, cache, properties, setting: (key: string) => context.findById_('settings', key)!.value };
}

test('listAiModels returns active image models newest first with their effort levels', () => {
  const s = subject({ pages: [{ data: [
    anthropicModel('old', { created_at: '2025-01-01T00:00:00Z' }),
    anthropicModel('new', { created_at: '2026-09-01T00:00:00Z' }),
    anthropicModel('text-only', { capabilities: { image_input: { supported: false } } }),
    anthropicModel('deprecated', { lifecycle: 'deprecated' }),
    anthropicModel('unknown', { capabilities: null }),
    anthropicModel('no-effort', { capabilities: { image_input: { supported: true }, effort: { supported: false }, thinking: { supported: false } } })
  ], has_more: false }] });
  const result = s.context.listAiModels({ provider: 'anthropic' });
  assert.equal(result.ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(result.data.models)), [
    { id: 'new', label: 'new', createdAt: '2026-09-01T00:00:00Z', efforts: ['low', 'medium', 'high'], thinking: 'adaptive' },
    { id: 'no-effort', label: 'no-effort', createdAt: '2026-01-01T00:00:00Z', efforts: [], thinking: '' },
    { id: 'old', label: 'old', createdAt: '2025-01-01T00:00:00Z', efforts: ['low', 'medium', 'high'], thinking: 'adaptive' }
  ]);
  assert.equal(s.requests[0].url, 'https://api.anthropic.com/v1/models?limit=1000');
  assert.equal(s.requests[0].request.headers['x-api-key'], 'sk-ant-secret-test-key');
});

test('listAiModels follows pagination', () => {
  const s = subject({ pages: [{ data: [anthropicModel('a')], has_more: true, last_id: 'a' }, { data: [anthropicModel('b')], has_more: false, last_id: 'b' }] });
  assert.deepEqual([...(s.context.listAiModels({ provider: 'anthropic' }) as ApiSuccess<{ models: AiModel[]; }>).data.models.map((model) => model.id)], ['a', 'b']);
  assert.equal(s.requests[1].url, 'https://api.anthropic.com/v1/models?limit=1000&after_id=a');
});

test('listAiModels caches by a key hash for six hours and refresh bypasses the cache', () => {
  const puts: [string, number][] = [];
  const s = subject({ onPut: (key, _value, seconds) => puts.push([key, seconds]) });
  s.context.listAiModels({ provider: 'anthropic' });
  s.context.listAiModels({ provider: 'anthropic' });
  assert.equal(s.requests.length, 1);
  assert.match(puts[0][0], /^ai_models_anthropic_[0-9a-f]{16}$/);
  assert.equal(puts[0][1], 21600);
  assert.ok(!puts[0][0].includes('secret'));
  s.context.listAiModels({ provider: 'anthropic', refresh: true });
  assert.equal(s.requests.length, 2);
});

test('listAiModels is owner only and reports a missing key or unknown provider', () => {
  const member = subject();
  member.context.currentEmail = 'stranger@example.com';
  assert.equal(member.context.listAiModels({ provider: 'anthropic' }).ok, false);
  assert.equal(member.requests.length, 0);
  assert.equal((subject({ noKey: true }).context.listAiModels({ provider: 'anthropic' }) as ApiFailure).error.code, 'AI_KEY_MISSING');
  assert.equal((subject().context.listAiModels({ provider: 'nope' }) as ApiFailure).error.code, 'CONFIG_ERROR');
});

test('listAiModels maps a failed list call to an AI error without leaking the key', () => {
  const s = subject({ listStatus: 401 });
  const result = s.context.listAiModels({ provider: 'anthropic' });
  assert.equal((result as ApiFailure).error.code, 'AI_AUTH');
  assert.ok(!JSON.stringify(result).includes('secret') && !s.logs.join('').includes('secret'));
});

test('updateAiSettings tests the connection with an image and then saves under the lock', () => {
  const s = subject();
  const result = s.context.updateAiSettings({ provider: 'anthropic', model: 'claude-sonnet-5-5', effort: 'medium' });
  assert.equal(result.ok, true);
  const post = s.requests.find((item) => item.request.method === 'post');
  const body = JSON.parse(post!.request.payload);
  assert.equal(post!.url, 'https://api.anthropic.com/v1/messages');
  assert.equal(body.model, 'claude-sonnet-5-5');
  assert.deepEqual(body.thinking, { type: 'adaptive' });
  assert.deepEqual(body.output_config, { effort: 'medium' });
  assert.equal(body.messages[0].content[0].type, 'image');
  assert.equal(body.messages[0].content[1].text, 'Reply exactly OK.');
  assert.deepEqual([s.setting('ai_provider'), s.setting('ai_model'), s.setting('ai_effort'), s.setting('ai_thinking')], ['anthropic', 'claude-sonnet-5-5', 'medium', 'adaptive']);
});

test('updateAiSettings rejects a model outside the list or an unsupported effort before any API test', () => {
  for (const payload of [{ provider: 'anthropic', model: 'claude-unknown', effort: 'low' }, { provider: 'anthropic', model: 'claude-sonnet-5', effort: 'max' }, { provider: 'anthropic', model: 'claude-sonnet-5', effort: '' }]) {
    const s = subject();
    const result = s.context.updateAiSettings(payload);
    assert.equal((result as ApiFailure).error.code, 'CONFIG_ERROR');
    assert.equal(s.requests.filter((item) => item.request.method === 'post').length, 0);
    assert.equal(s.setting('ai_model'), 'claude-sonnet-5');
  }
});

test('updateAiSettings omits thinking and effort for a model without them', () => {
  const s = subject({ pages: [{ data: [anthropicModel('plain', { capabilities: { image_input: { supported: true }, effort: { supported: false }, thinking: { supported: false } } })], has_more: false }] });
  assert.equal(s.context.updateAiSettings({ provider: 'anthropic', model: 'plain', effort: '' }).ok, true);
  const body = JSON.parse(s.requests.find((item) => item.request.method === 'post')!.request.payload);
  assert.equal(body.thinking, undefined);
  assert.equal(body.output_config, undefined);
  assert.equal(s.setting('ai_thinking'), '');
});

test('updateAiSettings keeps the saved settings when the connection test fails', () => {
  const s = subject({ status: 404, reply: { error: { type: 'not_found_error' } } });
  assert.equal((s.context.updateAiSettings({ provider: 'anthropic', model: 'claude-sonnet-5-5', effort: 'low' }) as ApiFailure).error.code, 'AI_NOT_FOUND');
  assert.equal(s.setting('ai_model'), 'claude-sonnet-5');
});

test('legacy anthropic settings endpoints are gone from the source and the UI', () => {
  const sources = (fs.readdirSync(SRC, { recursive: true }) as string[]).filter((name) => /\.(js|html)$/.test(name)).map((name) => fs.readFileSync(path.join(SRC, name), 'utf8')).join('\n');
  assert.doesNotMatch(sources, /updateAnthropicSettings|testAnthropicSettings|testAnthropicConnection_|receiptAnthropicConfig_/);
});

test('registerAiKey verifies the key with a model list call, then stores it and returns only the last four characters', () => {
  const s = subject({ noKey: true });
  const result = s.context.registerAiKey({ provider: 'anthropic', key: '  sk-ant-new-key-WXYZ ' });
  assert.equal(result.ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(result.data)), { id: 'anthropic', label: 'Anthropic', registered: true, last4: 'WXYZ', detected: true, baseUrl: '' });
  assert.equal(s.properties.ANTHROPIC_API_KEY, 'sk-ant-new-key-WXYZ');
  assert.equal(s.requests[0].request.headers['x-api-key'], 'sk-ant-new-key-WXYZ');
  assert.ok(!JSON.stringify(result).includes('new-key'));
});

test('registerAiKey keeps the stored key when the new key is rejected and never echoes it', () => {
  const s = subject({ listStatus: 401 });
  const result = s.context.registerAiKey({ provider: 'anthropic', key: 'sk-ant-bad-key-0000' });
  assert.equal((result as ApiFailure).error.code, 'AI_KEY_INVALID');
  assert.equal((result as ApiFailure).error.message, 'API key ไม่ถูกต้อง กรุณาตรวจสอบ API key');
  assert.equal(s.properties.ANTHROPIC_API_KEY, 'sk-ant-secret-test-key');
  assert.ok(!JSON.stringify(result).includes('bad-key') && !s.logs.join('').includes('bad-key'));
});

test('registerAiKey is owner only and rejects empty or malformed keys without calling the API', () => {
  const member = subject();
  member.context.currentEmail = 'stranger@example.com';
  assert.equal(member.context.registerAiKey({ provider: 'anthropic', key: 'sk-ant-x' }).ok, false);
  for (const key of ['', '   ', 'sk-ant has space', 'x'.repeat(501)]) {
    const s = subject();
    assert.equal((s.context.registerAiKey({ provider: 'anthropic', key }) as ApiFailure).error.code, 'VALIDATION_ERROR');
    assert.equal(s.requests.length, 0);
  }
  assert.equal(member.requests.length, 0);
});

test('admin data reports key registration and the last four characters only', () => {
  const s = subject();
  const result = JSON.parse(JSON.stringify(s.context.getAdminData()));
  assert.deepEqual(result.data.aiProviders, [{ id: 'anthropic', label: 'Anthropic', registered: true, last4: '-key' }, { id: 'gemini', label: 'Google Gemini', registered: false, last4: '' },
    { id: 'openai', label: 'OpenAI', registered: false, last4: '' }, { id: 'xai', label: 'xAI', registered: false, last4: '' }, { id: 'openrouter', label: 'OpenRouter', registered: false, last4: '' }, { id: 'custom', label: 'URL ที่กำหนดเอง', registered: false, last4: '' }]);
  assert.deepEqual(result.data.aiSettings, { provider: 'anthropic', model: 'claude-sonnet-5', effort: 'low', baseUrl: '' });
  assert.ok(!JSON.stringify(result).includes('secret'));
});

test('an active member cannot list models, register a key or change AI settings', () => {
  const s = subject();
  s.context.appendRow_('users', { email: 'member@example.com', displayName: 'Member', role: 'member', active: true, createdAt: '2026-10-19' });
  s.context.currentEmail = 'member@example.com';
  for (const [name, payload] of [['listAiModels', { provider: 'anthropic' }], ['registerAiKey', { provider: 'anthropic', key: 'sk-ant-member-key' }], ['updateAiSettings', { provider: 'anthropic', model: 'claude-sonnet-5-5', effort: 'low' }]] as [keyof ClientApi, object][]) {
    const result = (s.context[name] as (payload: object) => ApiResponse<unknown>)(payload);
    assert.equal((result as ApiFailure).error.code, 'UNAUTHORIZED', name);
  }
  assert.equal(s.requests.length, 0);
  assert.equal(s.properties.ANTHROPIC_API_KEY, 'sk-ant-secret-test-key');
  assert.equal(s.setting('ai_model'), 'claude-sonnet-5');
});

const geminiModel = (name: string, methods = ['generateContent', 'countTokens']) => ({ name: 'models/' + name, displayName: name.toUpperCase(), supportedGenerationMethods: methods });

function geminiSubject(options: SubjectOptions = {}) {
  return subject({ properties: { GEMINI_API_KEY: 'AIza-secret-gemini-key' }, pages: [{ models: [geminiModel('gemini-9-pro'), geminiModel('gemini-9-flash')] }], ...options });
}

test('Gemini list keeps generateContent chat models, drops non-vision families and follows page tokens', () => {
  const s = geminiSubject({ pages: [
    { models: [geminiModel('gemini-9-pro'), geminiModel('gemini-embedding-9', ['embedContent']), geminiModel('gemini-9-flash-image'), geminiModel('gemini-9-flash-preview-tts'), geminiModel('gemma-9-27b-it'), geminiModel('aqa')], nextPageToken: 'page-2' },
    { models: [geminiModel('gemini-9-flash-live'), geminiModel('gemini-9-flash-native-audio'), geminiModel('gemini-robotics-er-9'), geminiModel('gemini-9-computer-use'), geminiModel('gemini-9-flash'), geminiModel('text-only', ['embedContent'])] }
  ] });
  const result = s.context.listAiModels({ provider: 'gemini' });
  assert.deepEqual(JSON.parse(JSON.stringify((result as ApiSuccess<{ models: AiModel[]; }>).data.models)), [
    { id: 'gemini-9-pro', label: 'GEMINI-9-PRO', createdAt: '', efforts: [], thinking: '' },
    { id: 'gemini-9-flash', label: 'GEMINI-9-FLASH', createdAt: '', efforts: [], thinking: '' }
  ]);
  assert.equal(s.requests[0].url, 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000');
  assert.equal(s.requests[1].url, 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000&pageToken=page-2');
  assert.equal(s.requests[0].request.headers['x-goog-api-key'], 'AIza-secret-gemini-key');
  assert.ok(s.requests.every((item) => !item.url.includes('secret')));
});

test('Gemini settings save without effort after an image connection test sent in the native format', () => {
  const s = geminiSubject({ reply: { candidates: [{ content: { parts: [{ text: 'OK' }] }, finishReason: 'STOP' }], modelVersion: 'gemini-9-flash', usageMetadata: { promptTokenCount: 1 } } });
  assert.equal((s.context.updateAiSettings({ provider: 'gemini', model: 'gemini-9-flash', effort: 'low' }) as ApiFailure).error.code, 'CONFIG_ERROR');
  const result = s.context.updateAiSettings({ provider: 'gemini', model: 'gemini-9-flash', effort: '' });
  assert.equal(result.ok, true);
  const post = s.requests.find((item) => item.request.method === 'post');
  const body = JSON.parse(post!.request.payload);
  assert.equal(post!.url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-9-flash:generateContent');
  assert.equal(post!.request.headers['x-goog-api-key'], 'AIza-secret-gemini-key');
  assert.ok(body.systemInstruction.parts[0].text.startsWith('You extract structured data'));
  assert.deepEqual(Object.keys(body.contents[0].parts[0]), ['inlineData']);
  assert.equal(body.contents[0].parts[0].inlineData.mimeType, 'image/jpeg');
  assert.equal(body.contents[0].parts[1].text, 'Reply exactly OK.');
  assert.deepEqual(body.generationConfig, { maxOutputTokens: 16384, responseMimeType: 'application/json' });
  assert.equal(body.thinking, undefined);
  assert.deepEqual([s.setting('ai_provider'), s.setting('ai_model'), s.setting('ai_effort'), s.setting('ai_thinking')], ['gemini', 'gemini-9-flash', '', '']);
});

test('Gemini response parsing skips thought parts and treats MAX_TOKENS as truncated', () => {
  const adapter = geminiSubject().context.aiProvider_('gemini');
  const parsed = adapter.parseResponse({ candidates: [{ content: { parts: [{ text: 'thinking', thought: true }, { text: '{"a":' }, { text: '1}' }] }, finishReason: 'STOP' }], modelVersion: 'v', usageMetadata: { totalTokenCount: 3 } });
  assert.equal(parsed.text, '{"a":1}');
  assert.equal(parsed.truncated, false);
  assert.equal(adapter.parseResponse({ candidates: [{ content: { parts: [{ text: '{' }] }, finishReason: 'MAX_TOKENS' }] }).truncated, true);
  assert.equal(adapter.parseResponse({ promptFeedback: { blockReason: 'SAFETY' } }).text, '');
  // Cast: a partial fixture with only the fields this test reads.
  assert.equal(adapter.parseResponse({ error: { code: 400, status: 'INVALID_ARGUMENT' } } as unknown as AiResponseBody).errorType, 'INVALID_ARGUMENT');
});

test('a Gemini 503 maps to the overloaded error', () => {
  const s = geminiSubject({ pages: [{ models: [geminiModel('gemini-9-flash')] }], status: 503, reply: { error: { status: 'UNAVAILABLE' } } });
  assert.equal((s.context.updateAiSettings({ provider: 'gemini', model: 'gemini-9-flash', effort: '' }) as ApiFailure).error.code, 'AI_OVERLOADED');
  assert.ok(!s.logs.join('').includes('secret'));
});

test('key prefixes detect the provider in order without trusting sk- for Anthropic or OpenRouter keys', () => {
  const detect = subject().context.aiDetectProvider_;
  for (const [key, provider] of [
    ['sk-ant-api03-abc', 'anthropic'], ['AIzaSyAbc', 'gemini'], ['sk-or-v1-abc', 'openrouter'], ['xai-abc', 'xai'],
    ['sk-proj-abc', 'openai'], ['sk-abc', 'openai'], ['  sk-ant-api03-abc ', 'anthropic'],
    ['AQ.Ab8RN6abc', 'gemini'], ['aq.lowercase', ''], ['AQabc-no-dot', ''], ['aiza-lowercase', ''], ['SK-ANT-abc', ''], ['ant-sk-abc', ''], ['', ''], [null, '']
  ]) assert.equal(detect(key), provider, String(key));
});

test('registerAiKey uses the detected provider over the manual choice and verifies it with that provider list API', () => {
  const s = subject({ noKey: true, pages: [{ models: [geminiModel('gemini-9-flash')] }] });
  const result = s.context.registerAiKey({ provider: 'anthropic', key: 'AIzaSy-new-gemini-key' });
  assert.equal(result.ok, true);
  assert.equal(result.data.id, 'gemini');
  assert.equal(result.data.detected, true);
  assert.equal(s.properties.GEMINI_API_KEY, 'AIzaSy-new-gemini-key');
  assert.equal(s.properties.ANTHROPIC_API_KEY, undefined);
  assert.ok(s.requests[0].url.startsWith('https://generativelanguage.googleapis.com/'));
});

test('an undetectable key needs a manual provider and is still verified before saving', () => {
  const s = subject({ noKey: true });
  assert.equal((s.context.registerAiKey({ key: 'unknown-format-key' }) as ApiFailure).error.code, 'AI_PROVIDER_UNKNOWN');
  assert.equal(s.requests.length, 0);
  const result = s.context.registerAiKey({ provider: 'anthropic', key: 'unknown-format-key' });
  assert.equal(result.ok, true);
  assert.equal(result.data.detected, false);
  assert.equal(s.requests.length, 1);
  assert.equal(s.properties.ANTHROPIC_API_KEY, 'unknown-format-key');
});

test('a manual provider that is not implemented is refused without any request or save', () => {
  const s = subject({ noKey: true });
  const result = s.context.registerAiKey({ provider: 'meta', key: 'odd-format-key' });
  assert.equal((result as ApiFailure).error.code, 'AI_PROVIDER_UNSUPPORTED');
  assert.equal((result as ApiFailure).error.message, 'ยังไม่รองรับผู้ให้บริการนี้ (meta)');
  assert.equal(s.requests.length, 0);
  assert.deepEqual(JSON.parse(JSON.stringify(s.properties)), {});
});

test('a detected key that fails its model list check is not saved', () => {
  const s = subject({ noKey: true, listStatus: 401 });
  assert.equal(s.context.registerAiKey({ key: 'AIzaSy-bad-key' }).ok, false);
  assert.equal(s.properties.GEMINI_API_KEY, undefined);
});

test('both Gemini key formats register as Gemini after the model list check', () => {
  for (const key of ['AIzaSy-gemini-key-AAAA', 'AQ.Ab8RN6-gemini-key-I-OA']) {
    const s = subject({ noKey: true, pages: [{ models: [geminiModel('gemini-9-flash')] }] });
    const result = s.context.registerAiKey({ key });
    assert.equal((result as ApiSuccess<AiKeyRegistration>).data.id, 'gemini');
    assert.equal((result as ApiSuccess<AiKeyRegistration>).data.detected, true);
    assert.equal(s.requests[0].request.headers['x-goog-api-key'], key);
    assert.equal(s.properties.GEMINI_API_KEY, key);
  }
});

test('a key rejected with 400, 401 or 403 at registration is reported as a wrong key, not as an admin problem', () => {
  for (const status of [400, 401, 403]) {
    const s = subject({ noKey: true, listStatus: status });
    const result = s.context.registerAiKey({ key: 'AIzaSy-wrong-key' });
    assert.equal((result as ApiFailure).error.code, 'AI_KEY_INVALID', String(status));
    assert.equal((result as ApiFailure).error.message, 'API key ไม่ถูกต้อง กรุณาตรวจสอบ API key');
    assert.equal(s.properties.GEMINI_API_KEY, undefined);
  }
  assert.equal((subject({ noKey: true, listStatus: 429 }).context.registerAiKey({ key: 'AIzaSy-busy-key' }) as ApiFailure).error.code, 'AI_RATE_LIMIT');
});

const compatPages: Record<string, object> = {
  openai: { data: [
    { id: 'gpt-9', created: 300 }, { id: 'gpt-9-mini', created: 400 }, { id: 'text-embedding-9', created: 500 }, { id: 'whisper-9', created: 500 },
    { id: 'gpt-9-realtime', created: 500 }, { id: 'gpt-image-9', created: 500 }, { id: 'dall-e-9', created: 500 }, { id: 'omni-moderation-9', created: 500 },
    { id: 'gpt-9-codex', created: 500 }, { id: 'sora-9', created: 500 }, { id: 'gpt-9-search-preview', created: 500 }, { id: 'gpt-9-transcribe', created: 500 }
  ] },
  xai: { models: [{ id: 'grok-9-vision', created: 200, input_modalities: ['text', 'image'] }, { id: 'grok-9-text', created: 300, input_modalities: ['text'] }, { id: 'grok-9', created: 400, input_modalities: ['image', 'text'] }] },
  openrouter: { data: [
    { id: 'anthropic/claude-9', name: 'Anthropic: Claude 9', created: 100, architecture: { input_modalities: ['text', 'image'] } },
    { id: 'meta/llama-text', name: 'Meta: Llama Text', created: 900, architecture: { input_modalities: ['text'] } },
    { id: 'google/gemini-9', name: 'Google: Gemini 9', created: 500, architecture: { input_modalities: ['image', 'text', 'file'] } },
    { id: 'broken/no-architecture', created: 999 }
  ] }
};

test('OpenAI-compatible keys are detected, verified with a Bearer list call and stored under their own property', () => {
  for (const [key, id, url, property] of [
    ['sk-proj-new-key-AAAA', 'openai', 'https://api.openai.com/v1/models', 'OPENAI_API_KEY'],
    ['sk-legacy-key-BBBB', 'openai', 'https://api.openai.com/v1/models', 'OPENAI_API_KEY'],
    ['xai-new-key-CCCC', 'xai', 'https://api.x.ai/v1/language-models', 'XAI_API_KEY'],
    ['sk-or-v1-new-key-DDDD', 'openrouter', 'https://openrouter.ai/api/v1/models', 'OPENROUTER_API_KEY']
  ]) {
    const s = subject({ noKey: true, pages: [compatPages[id]] });
    const result = s.context.registerAiKey({ provider: 'anthropic', key });
    assert.equal(result.ok, true, key);
    assert.equal(result.data.id, id);
    assert.equal(result.data.detected, true);
    assert.equal(s.requests[0].url, url);
    assert.equal(s.requests[0].request.headers.Authorization, 'Bearer ' + key);
    assert.deepEqual(JSON.parse(JSON.stringify(s.properties)), { [property]: key });
    assert.ok(!JSON.stringify(result).includes('new-key') && !s.logs.join('').includes(key));
  }
});

test('OpenAI-compatible lists keep only image-capable models, newest first', () => {
  const ids = (id: string): AiModel[] => {
    const s = subject({ properties: { OPENAI_API_KEY: 'sk-o', XAI_API_KEY: 'xai-x', OPENROUTER_API_KEY: 'sk-or-r' }, pages: [compatPages[id]] });
    return JSON.parse(JSON.stringify((s.context.listAiModels({ provider: id }) as ApiSuccess<{ models: AiModel[]; }>).data.models));
  };
  assert.deepEqual(ids('openai'), [
    { id: 'gpt-9-mini', label: 'gpt-9-mini', createdAt: 400, efforts: [], thinking: '' },
    { id: 'gpt-9', label: 'gpt-9', createdAt: 300, efforts: [], thinking: '' }
  ]);
  assert.deepEqual(ids('xai').map((model) => model.id), ['grok-9', 'grok-9-vision']);
  assert.deepEqual(ids('openrouter').map((model) => [model.id, model.label]), [['google/gemini-9', 'Google: Gemini 9'], ['anthropic/claude-9', 'Anthropic: Claude 9']]);
});

test('OpenAI-compatible settings save without effort after an image connection test in chat/completions format', () => {
  for (const [id, property, url, tokensField] of [
    ['openai', 'OPENAI_API_KEY', 'https://api.openai.com/v1/chat/completions', 'max_completion_tokens'],
    ['xai', 'XAI_API_KEY', 'https://api.x.ai/v1/chat/completions', 'max_tokens'],
    ['openrouter', 'OPENROUTER_API_KEY', 'https://openrouter.ai/api/v1/chat/completions', 'max_tokens']
  ]) {
    const model = id === 'openai' ? 'gpt-9' : id === 'xai' ? 'grok-9' : 'google/gemini-9';
    const s = subject({ properties: { [property]: 'secret-' + id }, pages: [compatPages[id]], reply: { model, choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1 } } });
    assert.equal((s.context.updateAiSettings({ provider: id, model, effort: 'low' }) as ApiFailure).error.code, 'CONFIG_ERROR');
    const result = s.context.updateAiSettings({ provider: id, model, effort: '' });
    assert.equal(result.ok, true, id);
    const post = s.requests.find((item) => item.request.method === 'post');
    const body = JSON.parse(post!.request.payload);
    assert.equal(post!.url, url);
    assert.equal(post!.request.headers.Authorization, 'Bearer secret-' + id);
    assert.equal(body.model, model);
    assert.equal(body.messages[0].role, 'system');
    assert.match(body.messages[0].content, /Thai retail receipts/);
    assert.equal(body.messages[1].content[0].type, 'image_url');
    assert.match(body.messages[1].content[0].image_url.url, /^data:image\/jpeg;base64,\/9j\//);
    assert.deepEqual(body.messages[1].content[1], { type: 'text', text: 'Reply exactly OK.' });
    assert.equal(body[tokensField], 16384);
    assert.deepEqual(body.response_format, { type: 'json_object' });
    assert.equal(body.reasoning_effort, undefined);
    assert.deepEqual([s.setting('ai_provider'), s.setting('ai_model'), s.setting('ai_effort'), s.setting('ai_thinking')], [id, model, '', '']);
    assert.ok(!s.logs.join('').includes('secret-'));
  }
});

test('OpenAI-compatible responses join text parts and treat finish_reason length as truncated', () => {
  const adapter = subject().context.aiProvider_('openai');
  assert.deepEqual(JSON.parse(JSON.stringify(adapter.parseResponse({ model: 'gpt-9', choices: [{ message: { content: ' {"a":1} ' }, finish_reason: 'stop' }], usage: { total_tokens: 3 } }))),
    { text: '{"a":1}', truncated: false, stopReason: 'stop', model: 'gpt-9', usage: { total_tokens: 3 }, errorType: '' });
  assert.equal(adapter.parseResponse({ choices: [{ message: { content: [{ type: 'text', text: '{"a"' }, { type: 'text', text: ':1}' }] }, finish_reason: 'length' }] }).text, '{"a":1}');
  assert.equal(adapter.parseResponse({ choices: [{ message: { content: '{' }, finish_reason: 'length' }] }).truncated, true);
  assert.equal(adapter.parseResponse({ error: { type: 'invalid_request_error' } }).errorType, 'invalid_request_error');
});

test('custom base URLs must be public https addresses', () => {
  const check = subject().context.aiCustomBaseUrl_;
  for (const [value, expected] of [
    ['https://llm.example.com/v1', 'https://llm.example.com/v1'], [' https://LLM.example.com/v1/ ', 'https://llm.example.com/v1'], ['https://llm.example.com:8443/api', 'https://llm.example.com:8443/api'],
    ['https://8.8.8.8/v1', 'https://8.8.8.8/v1'], ['https://172.32.0.1/v1', 'https://172.32.0.1/v1'],
    ['http://llm.example.com/v1', ''], ['https://localhost/v1', ''], ['https://LOCALHOST:8080', ''], ['https://app.localhost/v1', ''],
    ['https://127.0.0.1/v1', ''], ['https://127.1.2.3', ''], ['https://10.0.0.5/v1', ''], ['https://172.16.0.1', ''], ['https://172.31.255.255', ''],
    ['https://192.168.1.10/v1', ''], ['https://169.254.169.254/latest', ''], ['https://0.0.0.0', ''], ['https://100.64.0.1', ''], ['https://2130706433', ''],
    ['https://[::1]/v1', ''], ['https://user:pass@llm.example.com/v1', ''], ['https://llm.example.com/v1?x=1', ''], ['https://llm.example.com/v1#x', ''], ['ftp://llm.example.com', ''], ['', ''], [null, '']
  ]) assert.equal(check(value), expected, String(value));
});

test('a custom URL key is registered as custom even when it looks like an OpenAI key, and the URL is kept in settings', () => {
  const s = subject({ noKey: true, pages: [{ data: [{ id: 'local-vision' }, { id: 'local-text' }] }] });
  for (const baseUrl of ['http://llm.example.com/v1', 'https://localhost:8080/v1', 'https://192.168.1.5/v1', '']) {
    const refused = s.context.registerAiKey({ provider: 'custom', key: 'sk-proxy-key-EEEE', baseUrl });
    assert.equal((refused as ApiFailure).error.code, 'VALIDATION_ERROR', baseUrl);
    assert.equal((refused as ApiFailure).error.message, 'URL ต้องขึ้นต้นด้วย https:// และต้องไม่ใช่ localhost หรือที่อยู่ IP ภายใน');
  }
  assert.equal(s.requests.length, 0);
  const result = s.context.registerAiKey({ provider: 'custom', key: 'sk-proxy-key-EEEE', baseUrl: 'https://llm.example.com/v1/' });
  assert.equal(result.ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(result.data)), { id: 'custom', label: 'URL ที่กำหนดเอง', registered: true, last4: 'EEEE', detected: false, baseUrl: 'https://llm.example.com/v1' });
  assert.equal(s.requests[0].url, 'https://llm.example.com/v1/models');
  assert.equal(s.requests[0].request.headers.Authorization, 'Bearer sk-proxy-key-EEEE');
  assert.deepEqual(JSON.parse(JSON.stringify(s.properties)), { CUSTOM_AI_API_KEY: 'sk-proxy-key-EEEE' });
  assert.equal(s.setting('ai_custom_base_url'), 'https://llm.example.com/v1');
  assert.equal((s.context.getAdminData() as ApiSuccess<AdminData>).data.aiSettings.baseUrl, 'https://llm.example.com/v1');
});

test('a custom provider lists every model and saves without response_format', () => {
  const s = subject({ properties: { CUSTOM_AI_API_KEY: 'custom-secret' }, pages: [{ data: [{ id: 'local-vision' }, { id: 'local-text' }] }], reply: { choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }] } });
  s.context.appendRow_('settings', { key: 'ai_custom_base_url', value: 'https://llm.example.com/v1' });
  assert.deepEqual([...(s.context.listAiModels({ provider: 'custom' }) as ApiSuccess<{ models: AiModel[]; }>).data.models.map((model) => model.id)], ['local-vision', 'local-text']);
  const result = s.context.updateAiSettings({ provider: 'custom', model: 'local-vision', effort: '' });
  assert.equal(result.ok, true);
  const post = s.requests.find((item) => item.request.method === 'post');
  assert.equal(post!.url, 'https://llm.example.com/v1/chat/completions');
  const body = JSON.parse(post!.request.payload);
  assert.equal(body.max_tokens, 16384);
  assert.equal(body.response_format, undefined);
  assert.equal(s.setting('ai_provider'), 'custom');
});

test('a custom URL edited into the sheet is checked again before any request', () => {
  for (const value of ['http://llm.example.com/v1', 'https://127.0.0.1/v1', '']) {
    const s = subject({ properties: { CUSTOM_AI_API_KEY: 'custom-secret' }, pages: [{ data: [{ id: 'local-vision' }] }] });
    s.context.appendRow_('settings', { key: 'ai_custom_base_url', value });
    assert.equal((s.context.listAiModels({ provider: 'custom' }) as ApiFailure).error.code, 'CONFIG_ERROR', value);
    assert.equal(s.requests.length, 0);
  }
});

function compareSubject(options: SubjectOptions = {}) {
  const s = subject({ properties: { GEMINI_API_KEY: 'AIza-secret-gemini-key' }, ...options });
  s.context.DriveApp = { getFileById: (id: string) => { if (id !== 'receipt-file') throw new Error('missing'); return { getBlob: () => ({ getContentType: () => 'image/jpeg', getBytes: () => [1, 2, 3] }) }; } };
  s.context.Utilities.base64Encode = () => 'AQID';
  return s;
}

test('compareReceiptModels analyzes one stored image with each target, keeps going after a failure and writes nothing', () => {
  const pages = [
    { data: [anthropicModel('claude-haiku-5-5'), anthropicModel('claude-sonnet-5-5')], has_more: false },
    { models: [geminiModel('gemini-9-flash')] }
  ];
  const receipt = { type: 'expense', date: '2026-10-01', amount: 120, vendor: 'Shop', category_id: 'household_food', confidence: 0.8,
    receipt_summary: { item_subtotal: '120.00', payment_total: '120.00', payment_status: 'confirmed' }, items: [{ name: 'Rice', quantity: 1, unit_price: '120.00', base_amount: '120.00', final_amount: '120.00' }] };
  const s = compareSubject({ pages, reply: { model: 'm', content: [{ type: 'text', text: JSON.stringify(receipt) }], usage: {} } });
  const business = s.context.readAll_('businesses')[0].id;
  const before = JSON.stringify((['transactions', 'receipts', 'receipt_items', 'settings'] as const).map((name) => s.context.readAll_(name)));
  const result: ReturnType<EditorApi['compareReceiptModels']> = JSON.parse(JSON.stringify(s.context.compareReceiptModels({ fileId: 'receipt-file', businessId: business, targets: [
    { provider: 'anthropic', model: 'claude-haiku-5-5', effort: 'low' }, { provider: 'anthropic', model: 'missing-model', effort: 'low' }, { provider: 'anthropic', model: 'claude-sonnet-5-5', effort: 'low' }
  ] })));
  assert.equal(result.ok, true);
  assert.deepEqual(result.data.results.map((row) => [row.model, row.ok, row.error || '']), [['claude-haiku-5-5', true, ''], ['missing-model', false, 'CONFIG_ERROR'], ['claude-sonnet-5-5', true, '']]);
  assert.equal(result.data.results[0].vendor, 'Shop');
  assert.equal(result.data.results[0].items!.length, 1);
  const posts = s.requests.filter((item) => item.request.method === 'post').map((item) => JSON.parse(item.request.payload));
  assert.deepEqual(posts.map((body) => body.model), ['claude-haiku-5-5', 'claude-sonnet-5-5']);
  assert.equal(posts[0].messages[0].content[0].source.data, 'AQID');
  assert.equal(JSON.stringify((['transactions', 'receipts', 'receipt_items', 'settings'] as const).map((name) => s.context.readAll_(name))), before);
  assert.equal(s.logs.filter((line) => String(line).startsWith('Receipt comparison ')).length, 3);
  assert.ok(!s.logs.join('').includes('secret'));
});

test('compareReceiptModels is owner only and validates its request before reading the image', () => {
  const s = compareSubject();
  const business = s.context.readAll_('businesses')[0].id;
  assert.equal((s.context.compareReceiptModels({ fileId: 'receipt-file', businessId: business, targets: [] }) as ApiFailure).error.code, 'VALIDATION_ERROR');
  assert.equal((s.context.compareReceiptModels({ fileId: 'receipt-file', businessId: 'nope', targets: [{ provider: 'anthropic', model: 'x' } as ReceiptModelTarget] }) as ApiFailure).error.code, 'VALIDATION_ERROR');
  s.context.appendRow_('users', { email: 'member@example.com', displayName: 'Member', role: 'member', active: true, createdAt: '2026-10-19' });
  s.context.currentEmail = 'member@example.com';
  assert.equal((s.context.compareReceiptModels({ fileId: 'receipt-file', businessId: business, targets: [{ provider: 'anthropic', model: 'x' } as ReceiptModelTarget] }) as ApiFailure).error.code, 'UNAUTHORIZED');
  assert.equal(s.requests.length, 0);
});

test('compareReceiptModels refuses a file without an image content type before calling any provider (#85)', () => {
  const s = compareSubject();
  const business = s.context.readAll_('businesses')[0].id;
  for (const contentType of [null, 'application/pdf']) {
    s.context.DriveApp = { getFileById: () => ({ getBlob: () => ({ getContentType: () => contentType, getBytes: () => [1, 2, 3] }) }) };
    const result = s.context.compareReceiptModels({ fileId: 'receipt-file', businessId: business, targets: [{ provider: 'anthropic', model: 'claude-haiku-5-5' } as ReceiptModelTarget] }) as ApiFailure;
    assert.equal(result.error.code, 'VALIDATION_ERROR', String(contentType));
  }
  assert.equal(s.requests.length, 0);
});
