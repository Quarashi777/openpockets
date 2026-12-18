import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { loadAppsScript } from './helpers/apps-script-env.ts';
import type { AppServer } from './helpers/apps-script-env.ts';
import { FakeSpreadsheet } from './helpers/fake-spreadsheet.ts';

const src = (name: string) => path.resolve(import.meta.dirname, '..', 'dist', name);

interface AnalysisOptions { model?: string; effort?: string; email?: string; noKey?: boolean; today?: string; throwFetch?: boolean; status?: number }
interface FetchRequest { payload: string }

function subject(apiResponse: object, options: AnalysisOptions = {}) {
  const spreadsheet = new FakeSpreadsheet();
  const rows = {
    users: [['email', 'display_name', 'role', 'active'], ['owner@example.com', 'Owner', 'owner', true], ['member@example.com', 'Member', 'member', true]],
    businesses: [['id', 'name_th', 'name_en', 'active'], ['household', 'บ้าน', 'Household', true], ['workshop', 'งานฝีมือ', 'Workshop', true]],
    categories: [['id', 'business_id', 'type', 'name_th', 'name_en', 'keywords', 'sort_order', 'active'], ['hh_food', 'household', 'expense', 'อาหาร', 'Food', 'market', 1, true], ['hh_other', 'household', 'expense', 'อื่นๆ', 'Other', '', 2, true], ['hh_income_other', 'household', 'income', 'อื่นๆ', 'Other', '', 1, true], ['ws_materials', 'workshop', 'expense', 'วัตถุดิบ', 'Raw materials', 'materials', 1, true], ['ws_other', 'workshop', 'expense', 'อื่นๆ', 'Other', '', 2, true]],
    settings: [['key', 'value'], ['anthropic_model', options.model || 'claude-sonnet-5'], ['anthropic_effort', options.effort || 'low']]
  };
  Object.entries(rows).forEach(([name, values]) => { const sheet = spreadsheet.insertSheet(name); sheet.getRange(1, 1, values.length, values[0].length).setValues(values); });
  let calls = 0;
  const context = loadAppsScript([src('ApiResponse.js'), src('SheetRepo.js'), src('AuthService.js'), src('ReceiptCalculation.js'), src('GeneralSettings.js'), src('ReceiptService.js'), src('AiProviders.js'), src('AiProviderAnthropic.js'), src('AiProviderGemini.js'), src('AiProviderOpenAiCompat.js')], {
    SpreadsheetApp: { getActiveSpreadsheet: () => spreadsheet },
    Session: { getActiveUser: () => ({ getEmail: () => options.email || 'owner@example.com' }) },
    PropertiesService: { getUserProperties: () => ({ getProperty: (key: string) => key === 'DATA_SPREADSHEET_ID' ? null : options.noKey ? '' : 'secret-test-key' }) },
    Utilities: { formatDate: () => options.today || '2026-09-10' },
    UrlFetchApp: { fetch: (_url: string, request: FetchRequest) => { calls += 1; (context as AppServer & { lastRequest?: FetchRequest }).lastRequest = request; if (options.throwFetch) throw new Error('timeout'); return { getResponseCode: () => options.status || 200, getContentText: () => JSON.stringify(apiResponse) }; } },
    console: { error: () => {} }, Date
  });
  // lastRequest is the last request sent to the AI.
  return { context: context as typeof context & { lastRequest: FetchRequest }, calls: () => calls };
}

test('oversized image is rejected before any Anthropic request', () => {
  const s = subject({});
  const result = s.context.analyzeReceipt({ base64: 'A'.repeat(4 * Math.ceil((10 * 1024 * 1024 + 3) / 3)), mimeType: 'image/jpeg', businessId: 'household' });
  assert.equal((result as ApiFailure).error?.code, 'VALIDATION_ERROR');
  assert.equal(s.calls(), 0);
});

test('archived business categories are excluded from the AI prompt', () => {
  const s = subject({ content: [{ text: '{"type":"expense","date":null,"amount":1,"category_id":"hh_food"}' }] });
  s.context.updateRow_('businesses', 'workshop', { active: false });
  assert.equal(s.context.analyzeReceipt({ base64: 'abc', mimeType: 'image/jpeg', businessId: 'household' }).ok, true);
  assert.doesNotMatch(JSON.parse(s.context.lastRequest.payload).messages[0].content[1].text, /ws_materials/);
});

test('selected business constrains AI categories and normalized line items', () => {
  const s = subject({ content: [{ text: JSON.stringify({
    type: 'expense', date: null, amount: '212.00', vendor: 'Marketplace', category_id: 'ws_materials', confidence: 0.9,
    receipt_summary: { item_subtotal: '266.00', order_discount: '54.00', shipping_fee: '38.00',
      shipping_discount: '38.00', coupon_scope: 'all_products', receipt_tax: '0.00', receipt_tax_mode: 'none',
      receipt_tax_scope: 'none', rounding: '0.00', payment_total: '212.00', payment_status: 'confirmed' },
    items: [
      { name: 'Pink item', quantity: 2, unit_price: '67.00', base_amount: '134.00', discount: '0.00',
        tax: '0.00', tax_mode: 'none', business_id: 'workshop', category_id: 'ws_materials', final_amount: '134.00',
        order_discount_eligible: true, shipping_eligible: true },
      { name: 'Blue item', quantity: 2, unit_price: '66.00', base_amount: '132.00', discount: '0.00',
        tax: '0.00', tax_mode: 'none', business_id: 'workshop', category_id: 'ws_materials', final_amount: '132.00',
        order_discount_eligible: true, shipping_eligible: true }
    ]
  }) }] });

  const result = s.context.analyzeReceipt({ base64: 'abc', mimeType: 'image/jpeg', businessId: 'household' });

  assert.equal(result.ok, true);
  assert.equal(result.data.categoryId, 'hh_other');
  assert.deepEqual(JSON.parse(JSON.stringify(result.data.items!.map((item) => [item.businessId, item.categoryId]))), [
    ['household', 'hh_other'], ['household', 'hh_other']
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(result.data.items!.map((item) => [item.quantity, item.unitPriceSatang, item.baseAmountSatang, item.finalAmountSatang]))), [
    [2, 6700, 13400, 13400], [2, 6600, 13200, 13200]
  ]);
  assert.equal(result.data.receiptSummary!.orderDiscountSatang, 5400);
  assert.equal(result.data.receiptSummary!.shippingFeeSatang, 3800);
  assert.equal(result.data.receiptSummary!.shippingDiscountSatang, 3800);
  const prompt = JSON.parse(s.context.lastRequest.payload).messages[0].content[1].text;
  assert.match(prompt, /selected business/i);
  assert.match(prompt, /quantity.*unit_price.*base_amount/is);
  assert.doesNotMatch(prompt, /ws_materials/);
});

test('analyzeReceipt sends one request and normalizes a valid result', () => {
  const s = subject({ content: [{ text: '{"type":"expense","date":"2569-09-01","amount":123.5,"vendor":"ร้าน","category_id":"hh_food","confidence":0.9}' }] });
  const result = s.context.analyzeReceipt({ base64: 'abc', mimeType: 'image/jpeg', businessId: 'household' });
  assert.equal(result.ok, true); assert.equal(result.data.date, '2026-09-01'); assert.equal(result.data.amount, 123.5); assert.equal(s.calls(), 1);
  const request = JSON.parse(s.context.lastRequest.payload); assert.equal(request.model, 'claude-sonnet-5'); assert.equal(request.max_tokens, 16384); assert.deepEqual(request.thinking, { type: 'adaptive' }); assert.deepEqual(request.output_config, { effort: 'low' }); assert.match(request.messages[0].content[1].text, /hh_food/); assert.equal(request.messages[0].content[0].source.data, 'abc');
});

test('analyzeReceipt joins every text block while ignoring thinking blocks', () => {
  const s = subject({ content: [{ type: 'thinking', thinking: 'private' }, { type: 'text', text: '{"type":"expense",' }, { type: 'text', text: '"date":null,"amount":5,"category_id":"hh_food","confidence":0.8}' }] });
  const result = s.context.analyzeReceipt({ base64: 'abc', mimeType: 'image/jpeg', businessId: 'household' });
  assert.equal(result.ok, true); assert.equal(result.data.amount, 5);
});

test('analyzeReceipt rejects a truncated Sonnet 5 response', () => {
  const s = subject({ stop_reason: 'max_tokens', content: [{ type: 'text', text: '{"type":"expense"' }] });
  const result = s.context.analyzeReceipt({ base64: 'abc', mimeType: 'image/jpeg', businessId: 'household' });
  assert.equal(result.ok, false); assert.equal(result.error.code, 'AI_TRUNCATED');
});

test('analyzeReceipt rejects a missing model before calling Anthropic', () => {
  const s = subject({}, { model: ' ' }); const result = s.context.analyzeReceipt({ base64: 'abc', mimeType: 'image/jpeg', businessId: 'household' });
  assert.equal(result.ok, false); assert.equal(result.error.code, 'CONFIG_ERROR'); assert.equal(s.calls(), 0);
});

test('analyzeReceipt records the provider with the model for the audit column', () => {
  const s = subject({ content: [{ type: 'text', text: '{"type":"expense","date":"2026-09-01","amount":10,"category_id":"hh_food","confidence":0.9}' }] }, { model: 'claude-sonnet-5-5' });
  const result = s.context.analyzeReceipt({ base64: 'abc', mimeType: 'image/jpeg', businessId: 'household' });
  assert.equal(result.ok, true); assert.equal(result.data.model, 'anthropic:claude-sonnet-5-5');
});

test('analyzeReceipt normalizes line items, discounts, tax modes and unknown values', () => {
  const response = { content: [{ text: JSON.stringify({
    type: 'expense', date: '2026-09-01', amount: '107.00', vendor: 'Market', category_id: 'hh_food', confidence: 0.9,
    receipt_summary: { item_subtotal: '100.00', receipt_discount: '-5.00', receipt_tax: '12.00', receipt_tax_mode: 'exclusive', rounding: '0.00', payment_total: '107.00' },
    items: [
      { name: 'สินค้า A', quantity: 2, unit_price: '50.00', base_amount: '100.00', discount: '10.00', tax: null, tax_mode: 'unknown', category_id: 'hh_food', final_amount: '100.00' },
      { name: 'วัตถุดิบ', quantity: null, unit_price: null, base_amount: null, discount: null, tax: null, tax_mode: 'unknown', business_id: 'workshop', category_id: 'ws_materials', final_amount: null }
    ]
  }) }] };
  const s = subject(response);
  const result = s.context.analyzeReceipt({ base64: 'abc', mimeType: 'image/jpeg', businessId: 'household' });
  assert.equal(result.ok, true);
  assert.equal(result.data.receiptSummary!.receiptDiscountSatang, 500);
  assert.equal(result.data.receiptSummary!.paymentTotalSatang, 10700);
  assert.equal(result.data.items![0].unitPriceSatang, 5000);
  assert.equal(result.data.items![0].discountSatang, 1000);
  assert.equal(result.data.items![1].unitPriceSatang, null);
  assert.equal(result.data.items![1].businessId, 'household');
  assert.equal(result.data.items![1].categoryId, 'hh_other');
  const prompt = JSON.parse(s.context.lastRequest.payload).messages[0].content[1].text;
  assert.match(prompt, /Never invent items/);
  assert.match(prompt, /Do not add inclusive tax/);
  assert.match(prompt, /business_id/);
});

test('analyzeReceipt separates order coupon, shipping, scope, and payment confirmation', () => {
  const s = subject({ content: [{ text: JSON.stringify({
    type: 'expense', date: null, amount: '281.00', vendor: 'Marketplace', category_id: 'hh_food', confidence: 0.8,
    receipt_summary: { item_subtotal: '320.00', order_discount: '-78.00', shipping_fee: '77.00',
      shipping_discount: '-38.00', coupon_scope: 'all_products', receipt_tax: '0.00', receipt_tax_mode: 'none',
      receipt_tax_scope: 'products_only', rounding: '0.00', payment_total: '281.00', payment_status: 'unknown' },
    items: [{ name: 'Shop', quantity: 4, unit_price: '80.00', base_amount: '320.00', discount: '0.00',
      tax: '0.00', tax_mode: 'none', business_id: 'household', category_id: 'hh_food', final_amount: '320.00',
      order_discount_eligible: true, shipping_eligible: true }]
  }) }] });
  const result = s.context.analyzeReceipt({ base64: 'abc', mimeType: 'image/jpeg', businessId: 'household' });
  assert.equal(result.ok, true);
  assert.equal(result.data.receiptSummary!.orderDiscountSatang, 7800);
  assert.equal(result.data.receiptSummary!.receiptDiscountSatang, 7800);
  assert.equal(result.data.receiptSummary!.shippingFeeSatang, 7700);
  assert.equal(result.data.receiptSummary!.shippingDiscountSatang, 3800);
  assert.equal(result.data.receiptSummary!.couponScope, 'all_products');
  assert.equal(result.data.receiptSummary!.paymentStatus, 'unknown');
  assert.equal(result.data.items![0].shippingEligible, true);
  const prompt = JSON.parse(s.context.lastRequest.payload).messages[0].content[1].text;
  assert.match(prompt, /ส่วนลดค่าจัดส่ง/);
  assert.match(prompt, /future.*coupon/i);
  assert.match(prompt, /delivery.*date/i);
});

test('analyzeReceipt falls back to matching other category and does not use future delivery dates', () => {
  const s = subject({ content: [{ text: '```json\n{"type":"expense","date":"2027-01-01","amount":50,"vendor":null,"category_id":"unknown","confidence":0.8}\n```' }] });
  const result = s.context.analyzeReceipt({ base64: 'abc', mimeType: 'image/jpeg', businessId: 'household' });
  assert.equal(result.ok, true); assert.equal(result.data.categoryId, 'hh_other'); assert.equal(result.data.confidence, 0.3); assert.equal(result.data.date, null);
});

for (const [name, response, options, code] of [
  ['missing key', {}, { noKey: true }, 'AI_KEY_MISSING'], ['http error', {}, { status: 500 }], ['timeout', {}, { throwFetch: true }],
  ['invalid json', { content: [{ text: 'nope' }] }, {}], ['null amount', { content: [{ text: '{"type":"expense","date":null,"amount":null,"category_id":"hh_food","confidence":0.2}' }] }, {}],
  ['unknown type', { content: [{ text: '{"type":"other","date":null,"amount":1,"category_id":"hh_food","confidence":0.2}' }] }, {}],
  ['bad request', { error: { type: 'invalid_request_error' } }, { status: 400 }, 'AI_REQUEST'],
  ['unauthorized', { error: { type: 'authentication_error' } }, { status: 401 }, 'AI_AUTH'],
  ['forbidden', { error: { type: 'permission_error' } }, { status: 403 }, 'AI_FORBIDDEN'],
  ['model unavailable', { error: { type: 'not_found_error' } }, { status: 404 }, 'AI_NOT_FOUND'],
  ['rate limited', { error: { type: 'rate_limit_error' } }, { status: 429 }, 'AI_RATE_LIMIT'],
  ['overloaded', { error: { type: 'overloaded_error' } }, { status: 529 }, 'AI_OVERLOADED']
] as [string, object, AnalysisOptions, string?][]) test(`analyzeReceipt returns AI_FAILED for ${name}`, () => {
  const s = subject(response, options); const result = s.context.analyzeReceipt({ base64: 'abc', mimeType: 'image/jpeg', businessId: 'household' });
  assert.equal(result.ok, false); assert.equal(result.error.code, code || 'AI_FAILED'); assert.ok(s.calls() <= 1);
});

test('analyzeReceipt does not add receipt tax again when item final amounts already include it', () => {
  const s = subject({ content: [{ text: JSON.stringify({
    type: 'expense', date: '2026-09-01', amount: '1137.66', vendor: 'Utility', category_id: 'hh_food', confidence: 0.9,
    receipt_summary: { item_subtotal: '1137.66', order_discount: '0.00', receipt_tax: '74.43', receipt_tax_mode: 'exclusive', receipt_tax_scope: 'products_only', rounding: '0.00', payment_total: '1137.66' },
    items: [{ name: 'Electricity charge', quantity: 1, unit_price: '1063.23', base_amount: '1063.23', discount: '0.00', tax: '74.43', tax_mode: 'exclusive', category_id: 'hh_food', final_amount: '1137.66' }]
  }) }] });
  const result = s.context.analyzeReceipt({ base64: 'abc', mimeType: 'image/jpeg', businessId: 'household' });
  assert.equal(result.ok, true);
  // The analysed lines go into the calculation as they are.
  const calc = s.context.calculateReceipt_({ ...result.data.receiptSummary, receiptDiscountSatang: 0 }, result.data.items as CheckedReceiptLine[]);
  assert.equal(calc.differenceSatang, 0);
  assert.equal(result.data.receiptSummary!.receiptTaxMode, 'inclusive');
});

test('analyzeReceipt keeps receipt tax exclusive when item finals exclude it', () => {
  const s = subject({ content: [{ text: JSON.stringify({
    type: 'expense', date: '2026-09-01', amount: '107.00', vendor: 'Market', category_id: 'hh_food', confidence: 0.9,
    receipt_summary: { item_subtotal: '100.00', order_discount: '0.00', receipt_tax: '7.00', receipt_tax_mode: 'exclusive', receipt_tax_scope: 'products_only', rounding: '0.00', payment_total: '107.00' },
    items: [{ name: 'A', quantity: 1, unit_price: '100.00', base_amount: '100.00', discount: '0.00', tax: null, tax_mode: 'none', category_id: 'hh_food', final_amount: '100.00' }]
  }) }] });
  const result = s.context.analyzeReceipt({ base64: 'abc', mimeType: 'image/jpeg', businessId: 'household' });
  assert.equal((result as ApiSuccess<ReceiptAnalysis>).data.receiptSummary!.receiptTaxMode, 'exclusive');
});

test('analyzeReceipt with Gemini settings sends the receipt image and records the Gemini model', () => {
  const s = subject({ candidates: [{ content: { parts: [{ text: 'hidden', thought: true }, { text: '{"type":"expense","date":"2026-09-01","amount":10,"category_id":"hh_food","confidence":0.9}' }] }, finishReason: 'STOP' }] });
  s.context.appendRow_('settings', { key: 'ai_provider', value: 'gemini' });
  s.context.appendRow_('settings', { key: 'ai_model', value: 'gemini-9-flash' });
  s.context.appendRow_('settings', { key: 'ai_effort', value: '' });
  const result = s.context.analyzeReceipt({ base64: 'abc', mimeType: 'image/jpeg', businessId: 'household' });
  assert.equal(result.ok, true);
  assert.equal(result.data.model, 'gemini:gemini-9-flash');
  assert.equal(result.data.amount, 10);
  const request = JSON.parse(s.context.lastRequest.payload);
  assert.equal(request.contents[0].parts[0].inlineData.data, 'abc');
  assert.match(request.contents[0].parts[1].text, /hh_food/);
});

test('analyzeReceipt with Gemini rejects a MAX_TOKENS response', () => {
  const s = subject({ candidates: [{ content: { parts: [{ text: '{"type":' }] }, finishReason: 'MAX_TOKENS' }] });
  s.context.appendRow_('settings', { key: 'ai_provider', value: 'gemini' });
  s.context.appendRow_('settings', { key: 'ai_model', value: 'gemini-9-flash' });
  assert.equal((s.context.analyzeReceipt({ base64: 'abc', mimeType: 'image/jpeg', businessId: 'household' }) as ApiFailure).error.code, 'AI_TRUNCATED');
});

test('AI key problems tell the owner to fix the key in settings and tell members to enter data and contact the owner', () => {
  for (const [options, code, owner, member] of [
    [{ status: 401 }, 'AI_AUTH', 'API key ของ AI ใช้ไม่ได้ กรุณาลงทะเบียน API key ใหม่ในการตั้งค่า', 'AI ใช้งานไม่ได้ชั่วคราว กรุณาแจ้งเจ้าของระบบ'],
    [{ noKey: true }, 'AI_KEY_MISSING', 'ยังไม่ได้ลงทะเบียน API key ของคุณ กรุณาใส่ API key ของคุณเองใน บัญชีของฉัน', 'AI ยังไม่พร้อมใช้งาน กรุณากรอกข้อมูลเองและแจ้งเจ้าของระบบ']
  ] as [AnalysisOptions, string, string, string][]) {
    for (const [email, message] of [['owner@example.com', owner], ['member@example.com', member]] as [string, string][]) {
      const result = subject({ error: { type: 'authentication_error' } }, { ...options, email }).context.analyzeReceipt({ base64: 'abc', mimeType: 'image/jpeg', businessId: 'household' });
      assert.deepEqual([(result as ApiFailure).error.code, (result as ApiFailure).error.message], [code, message], email);
    }
  }
  const busy = subject({}, { status: 429, email: 'member@example.com' }).context.analyzeReceipt({ base64: 'abc', mimeType: 'image/jpeg', businessId: 'household' });
  assert.equal((busy as ApiFailure).error.message, 'ใช้ AI ครบจำนวนที่กำหนดแล้ว กรุณาลองใหม่ภายหลัง');
});

test('analyzeReceipt sends two or three images in one request, in order, with the overlap rules, and returns the overlap check', () => {
  const s = subject({ content: [{ text: '{"type":"expense","date":"2026-09-01","amount":100,"vendor":"ร้าน","category_id":"hh_food","confidence":0.9,"receipt_summary":{"payment_total":"100"},"items":[{"name":"น้ำ","final_amount":"50","category_id":"hh_food"},{"name":"น้ำ","final_amount":"50","category_id":"hh_food"}],"overlap_check":{"status":"mismatch","suspected_duplicate_items":[2,2,9,"x"],"note":"line 2 may repeat"}}' }] });
  const result = s.context.analyzeReceipt({ images: [{ base64: 'first', mimeType: 'image/jpeg' }, { base64: 'second', mimeType: 'image/jpeg' }, { base64: 'third', mimeType: 'image/jpeg' }], businessId: 'household' });
  assert.equal(result.ok, true);
  assert.equal(s.calls(), 1);
  const content = JSON.parse(s.context.lastRequest.payload).messages[0].content;
  assert.deepEqual(content.slice(0, 3).map((block: { source: { data: string } }) => block.source.data), ['first', 'second', 'third']);
  assert.match(content[3].text, /The 3 images are consecutive/);
  assert.match(content[3].text, /Count each printed line only once/);
  assert.match(content[3].text, /Never merge separate printed lines that are identical/);
  assert.match(content[3].text, /overlap_check/);
  assert.equal(result.data.items!.length, 2);
  assert.deepEqual(JSON.parse(JSON.stringify(result.data.overlapCheck)), { status: 'mismatch', suspectedLineNos: [2], note: 'line 2 may repeat' });
});

test('a one-image analysis keeps the original prompt without the multi-image rules', () => {
  const s = subject({ content: [{ text: '{"type":"expense","date":"2026-09-01","amount":10,"category_id":"hh_food","confidence":0.9}' }] });
  assert.equal(s.context.analyzeReceipt({ base64: 'abc', mimeType: 'image/jpeg', businessId: 'household' }).ok, true);
  const content = JSON.parse(s.context.lastRequest.payload).messages[0].content;
  assert.equal(content.length, 2);
  assert.doesNotMatch(content[1].text, /overlap_check|consecutive/);
});

test('analyzeReceipt refuses more than three images or a non-JPEG image before any request', () => {
  const s = subject({});
  const image = { base64: 'abc', mimeType: 'image/jpeg' };
  assert.equal((s.context.analyzeReceipt({ images: [image, image, image, image], businessId: 'household' }) as ApiFailure).error?.code, 'VALIDATION_ERROR');
  assert.equal((s.context.analyzeReceipt({ images: [image, { base64: 'abc', mimeType: 'image/png' }], businessId: 'household' }) as ApiFailure).error?.code, 'VALIDATION_ERROR');
  assert.equal((s.context.analyzeReceipt({ images: [], businessId: 'household' }) as ApiFailure).error?.code, 'VALIDATION_ERROR');
  assert.equal(s.calls(), 0);
});

test('Gemini and OpenAI-compatible requests carry every image in order', () => {
  const s = subject({});
  const input = { system: 's', text: 't', images: [{ mimeType: 'image/jpeg', base64: 'one' }, { mimeType: 'image/jpeg', base64: 'two' }], maxTokens: 10 };
  // Only the model is set; the request builders read nothing else of the config here.
  const gemini = JSON.parse(s.context.aiProvider_('gemini').buildRequest('k', { model: 'm' } as AiConfig, input).options.payload as string);
  assert.deepEqual(gemini.contents[0].parts.map((part: { inlineData?: { data: string }; text?: string }) => part.inlineData ? part.inlineData.data : part.text), ['one', 'two', 't']);
  const openai = JSON.parse(s.context.aiProvider_('openai').buildRequest('k', { model: 'm' } as AiConfig, input).options.payload as string);
  assert.deepEqual(openai.messages[1].content.map((part: { image_url?: { url: string }; text?: string }) => part.image_url ? part.image_url.url : part.text), ['data:image/jpeg;base64,one', 'data:image/jpeg;base64,two', 't']);
});

test('a reply with a sentence around the JSON or a fenced block still parses, and an unreadable reply fails as AI_FAILED', () => {
  const body = '{"type":"expense","date":"2026-09-01","amount":10,"category_id":"hh_food","confidence":0.9}';
  for (const text of ['Here is the merged receipt:\n```json\n' + body + '\n```\nThe totals match.', 'Note first. ' + body]) {
    const s = subject({ content: [{ text }] });
    assert.equal(s.context.analyzeReceipt({ images: [{ base64: 'a', mimeType: 'image/jpeg' }, { base64: 'b', mimeType: 'image/jpeg' }], businessId: 'household' }).ok, true);
  }
  const s = subject({ content: [{ text: 'no json here' }] });
  assert.equal((s.context.analyzeReceipt({ base64: 'a', mimeType: 'image/jpeg', businessId: 'household' }) as ApiFailure).error.code, 'AI_FAILED');
});

test('several images of different stores give every store name, in order, joined with " / "', () => {
  const s = subject({ content: [{ text: '{"type":"expense","date":"2026-09-01","amount":100,"vendor":"North Mall","store_names":["North Mall"," Corner.Store ","North Mall","Bloomly",""],"category_id":"hh_food","confidence":0.9}' }] });
  const result = s.context.analyzeReceipt({ images: [{ base64: 'first', mimeType: 'image/jpeg' }, { base64: 'second', mimeType: 'image/jpeg' }], businessId: 'household' });
  assert.equal(result.ok, true);
  assert.equal(result.data.vendor, 'North Mall / Corner.Store / Bloomly');
  const content = JSON.parse(s.context.lastRequest.payload).messages[0].content;
  assert.match(content[2].text, /store_names/);
  // Without store_names the printed vendor stays.
  const one = subject({ content: [{ text: '{"type":"expense","date":"2026-09-01","amount":100,"vendor":"ร้าน","category_id":"hh_food","confidence":0.9}' }] });
  assert.equal((one.context.analyzeReceipt({ images: [{ base64: 'a', mimeType: 'image/jpeg' }, { base64: 'b', mimeType: 'image/jpeg' }], businessId: 'household' }) as ApiSuccess<ReceiptAnalysis>).data.vendor, 'ร้าน');
});

// Answers of several stores whose store list is missing, oddly shaped, or wrapped in other text still give a result.
test('several images: a missing, odd or wrapped store list never fails the analysis', () => {
  const body = (extra: string) => '{"type":"expense","date":"2026-09-01","amount":190,"vendor":"gammashop7","category_id":"hh_food","confidence":0.9' + extra + '}';
  const images = [{ base64: 'a', mimeType: 'image/jpeg' }, { base64: 'b', mimeType: 'image/jpeg' }, { base64: 'c', mimeType: 'image/jpeg' }];
  const cases: [string, string][] = [
    [body(''), 'gammashop7'],
    [body(',"store_names":"sunnyshop / Beta Official Shop"'), 'sunnyshop / Beta Official Shop'],
    [body(',"store_names":[{"name":"sunnyshop"},{"store_name":"Beta Official Shop"},null,3]'), 'sunnyshop / Beta Official Shop'],
    [body(',"store_names":null'), 'gammashop7'],
    ['Here is the JSON:\n```json\n' + body(',"store_names":["sunnyshop","gammashop7"]') + '\n```\nStores: {sunnyshop}, {gammashop7}', 'sunnyshop / gammashop7'],
    [body(',"store_names":["sunnyshop","gammashop7"]') + '\n' + body(''), 'sunnyshop / gammashop7']
  ];
  const got = cases.map(([text]) => { const result = subject({ content: [{ text }] }).context.analyzeReceipt({ images, businessId: 'household' }); return result.ok ? result.data.vendor : 'FAILED ' + result.error.code; });
  assert.deepEqual(got, cases.map((item) => item[1]));
});

// Three online-shop orders analyzed together (one card payment each).
const shopee = {
  sunnyshop: { amount: 543, vendor: 'sunnyshop', summary: { item_subtotal: '780', order_discount: '285', shipping_fee: '48', shipping_discount: '0', payment_total: '543' },
    items: [1, 2, 3, 4, 5, 6].map((n) => ({ name: 'เสื้อยืด ' + n, quantity: 1, unit_price: '130', base_amount: '130', final_amount: '130', category_id: 'hh_food' })) },
  beta: { amount: 1313, vendor: 'Beta Official Shop', summary: { item_subtotal: '1990', order_discount: '677', shipping_fee: '220', shipping_discount: '220', payment_total: '1313' },
    items: [{ name: 'หมอนยางพารา', quantity: 1, unit_price: '1990', base_amount: '1990', final_amount: '1990', category_id: 'hh_food' }] },
  gammashop7: { amount: 190, vendor: 'gammashop7', summary: { item_subtotal: '228', order_discount: '76', shipping_fee: '38', shipping_discount: '0', payment_total: '190' },
    items: [{ name: 'A', quantity: 1, unit_price: '139', base_amount: '139', final_amount: '139', category_id: 'hh_food' }, { name: 'B', quantity: 1, unit_price: '89', base_amount: '89', final_amount: '89', category_id: 'hh_food' }] }
};
const shopeeJson = (order: typeof shopee.beta, extra: object = {}) => JSON.stringify({ type: 'expense', date: '2026-12-10', amount: order.amount, vendor: order.vendor, category_id: 'hh_food', confidence: 0.9,
  receipt_summary: { ...order.summary, coupon_scope: 'all_products', receipt_tax_mode: 'none', receipt_tax_scope: 'none', payment_status: 'confirmed' }, items: order.items, ...extra });
const threeImages = [{ base64: 'a', mimeType: 'image/jpeg' }, { base64: 'b', mimeType: 'image/jpeg' }, { base64: 'c', mimeType: 'image/jpeg' }];
const analyzeText = (text: string) => subject({ content: [{ text }] }).context.analyzeReceipt({ images: threeImages, businessId: 'household' });

test('several stores: the store list in any shape, or the AI vendor, fills the vendor; it is never left empty when a name came back', () => {
  const merged = { amount: 2046, vendor: null as unknown, summary: { item_subtotal: '2998', order_discount: '1038', shipping_fee: '306', shipping_discount: '220', payment_total: '2046' },
    items: [...shopee.sunnyshop.items, ...shopee.beta.items, ...shopee.gammashop7.items] };
  const vendorOf = (extra: object, vendor: unknown = null) => {
    const result = analyzeText(shopeeJson({ ...merged, vendor } as unknown as typeof shopee.beta, extra));
    assert.equal(result.ok, true, JSON.stringify(result));
    return (result as ApiSuccess<ReceiptAnalysis>).data.vendor;
  };
  const expected = 'sunnyshop / Beta Official Shop / gammashop7';
  assert.equal(vendorOf({ store_names: [{ image: 1, store: 'sunnyshop' }, { image: 2, shop_name: 'Beta Official Shop' }, { image: 3, seller: 'gammashop7' }] }), expected);
  assert.equal(vendorOf({ store_names: { 1: 'sunnyshop', 2: 'Beta Official Shop', 3: 'gammashop7' } }), expected);
  assert.equal(vendorOf({ stores: ['sunnyshop', 'Beta Official Shop', 'gammashop7'] }), expected);
  assert.equal(vendorOf({ store_names: [{ image: 1 }] }, 'sunnyshop'), 'sunnyshop');
  assert.equal(vendorOf({ store_names: [] }, 'sunnyshop'), 'sunnyshop');
  // The prompt asks for every name in vendor too.
  const s = subject({ content: [{ text: shopeeJson(shopee.beta) }] });
  s.context.analyzeReceipt({ images: threeImages, businessId: 'household' });
  assert.match(JSON.parse(s.context.lastRequest.payload).messages[0].content[3].text, /"vendor": every store name/);
  assert.match(JSON.parse(s.context.lastRequest.payload).messages[0].content[3].text, /still return ONE JSON object: every summary amount/);
});

test('an answer split into one JSON per store is read whole: items, amounts and store names added up', () => {
  for (const text of [[shopee.sunnyshop, shopee.beta, shopee.gammashop7].map((order) => shopeeJson(order)).join('\n\n'),
    '[' + [shopee.sunnyshop, shopee.beta, shopee.gammashop7].map((order) => shopeeJson(order)).join(',') + ']',
    '```json\n' + shopeeJson(shopee.sunnyshop) + '\n```\n```json\n' + shopeeJson(shopee.beta) + '\n```\nและ ' + shopeeJson(shopee.gammashop7)]) {
    const result = analyzeText(text);
    assert.equal(result.ok, true, JSON.stringify(result));
    const data = (result as ApiSuccess<ReceiptAnalysis>).data;
    assert.equal(data.amount, 2046);
    assert.equal(data.vendor, 'sunnyshop / Beta Official Shop / gammashop7');
    assert.equal(data.items!.length, 9);
    const summary = data.receiptSummary!;
    assert.deepEqual([summary.paymentTotalSatang, summary.orderDiscountSatang, summary.shippingFeeSatang, summary.shippingDiscountSatang], [204600, 103800, 30600, 22000]);
    assert.equal(data.partialStores, undefined);
  }
});

test('an answer split into parts that cannot be added up is read as far as it goes and says only some stores were read', () => {
  const broken = JSON.stringify({ type: 'expense', vendor: 'gammashop7', amount: null });
  const result = analyzeText(shopeeJson(shopee.sunnyshop) + '\n' + shopeeJson(shopee.beta) + '\n' + broken);
  assert.equal(result.ok, true, JSON.stringify(result));
  const data = (result as ApiSuccess<ReceiptAnalysis>).data;
  assert.equal(data.partialStores, true);
  assert.equal(data.amount, 1856);
  assert.equal(data.vendor, 'sunnyshop / Beta Official Shop');
});

// 2026-12-12 on /dev (PR #129): the 9 items came through but the totals were sunnyshop's only (285 discount, 48 shipping,
// no payment total). Two answer shapes give exactly that; both must add up all three stores.
const shopeeTotals = (data: ReceiptAnalysis) => [data.amount, data.vendor, data.items!.length, data.receiptSummary!.paymentTotalSatang,
  data.receiptSummary!.orderDiscountSatang, data.receiptSummary!.shippingFeeSatang, data.receiptSummary!.shippingDiscountSatang];
const shopeeExpected = [2046, 'sunnyshop / Beta Official Shop / gammashop7', 9, 204600, 103800, 30600, 22000];
const okData = (result: ApiResponse<ReceiptAnalysis>) => { assert.equal(result.ok, true, JSON.stringify(result)); return (result as ApiSuccess<ReceiptAnalysis>).data; };
// sunnyshop prints no order total: its payment_total is null and only amount carries 543.
const sunnyshopNoTotal = { ...shopee.sunnyshop, summary: { ...shopee.sunnyshop.summary, payment_total: null as unknown as string } };

test('one JSON per store where only the first carries receipt_summary and the others put the amounts flat still adds up every store', () => {
  const flat = (order: typeof shopee.beta) => JSON.stringify({ type: 'expense', date: '2026-12-10', amount: order.amount, vendor: order.vendor, category_id: 'hh_food', confidence: 0.9,
    ...order.summary, items: order.items });
  const data = okData(analyzeText([shopeeJson(sunnyshopNoTotal), flat(shopee.beta), flat(shopee.gammashop7)].join('\n')));
  assert.deepEqual(shopeeTotals(data), shopeeExpected);
  assert.equal(data.partialStores, undefined);
});

test('one JSON whose summary is the first store\'s and which lists each store\'s totals inside still adds up every store', () => {
  const stores = [sunnyshopNoTotal, shopee.beta, shopee.gammashop7].map((order) => ({ store_name: order.vendor, amount: order.amount, receipt_summary: order.summary }));
  const text = JSON.stringify({ type: 'expense', date: '2026-12-10', amount: 543, vendor: 'sunnyshop', category_id: 'hh_food', confidence: 0.9,
    receipt_summary: { ...sunnyshopNoTotal.summary, coupon_scope: 'all_products', receipt_tax_mode: 'none' }, items: [...shopee.sunnyshop.items, ...shopee.beta.items, ...shopee.gammashop7.items], stores });
  assert.deepEqual(shopeeTotals(okData(analyzeText(text))), shopeeExpected);
});

test('one JSON per store, sunnyshop without a printed total: its amount is its payment', () => {
  assert.deepEqual(shopeeTotals(okData(analyzeText([sunnyshopNoTotal, shopee.beta, shopee.gammashop7].map((order) => shopeeJson(order)).join('\n')))), shopeeExpected);
});

test('the PR #128 shape (one JSON already added up for all stores) and a one-image receipt read as before', () => {
  const merged = { amount: 2046, vendor: 'sunnyshop / Beta Official Shop / gammashop7', summary: { item_subtotal: '2998', order_discount: '1038', shipping_fee: '306', shipping_discount: '220', payment_total: '2046' },
    items: [...shopee.sunnyshop.items, ...shopee.beta.items, ...shopee.gammashop7.items] };
  assert.deepEqual(shopeeTotals(okData(analyzeText(shopeeJson(merged as unknown as typeof shopee.beta)))), shopeeExpected);
  // One image: nothing is added, a missing payment total stays missing.
  const one = subject({ content: [{ text: shopeeJson(sunnyshopNoTotal as unknown as typeof shopee.beta) }] });
  const data = okData(one.context.analyzeReceipt({ base64: 'a', mimeType: 'image/jpeg', businessId: 'household' }));
  assert.deepEqual([data.amount, data.vendor, data.items!.length, data.receiptSummary!.paymentTotalSatang, data.receiptSummary!.orderDiscountSatang], [543, 'sunnyshop', 6, null, 28500]);
});

// Reviewer findings on 3698f58: shapes the AI can plausibly return when sunnyshop prints no order total.
test('nested stores: a store with neither total nor amount is worked out from its own summary; items inside the stores are kept', () => {
  const noAmount = { ...sunnyshopNoTotal, amount: null as unknown as number };
  const nested = (orders: (typeof shopee.beta)[], withItemsInside: boolean) => JSON.stringify({ type: 'expense', date: '2026-12-10', amount: null, vendor: 'sunnyshop', category_id: 'hh_food', confidence: 0.9,
    ...(withItemsInside ? {} : { items: [...shopee.sunnyshop.items, ...shopee.beta.items, ...shopee.gammashop7.items] }),
    stores: orders.map((order) => ({ store_name: order.vendor, amount: order.amount, receipt_summary: order.summary, ...(withItemsInside ? { items: order.items } : {}) })) });
  assert.deepEqual(shopeeTotals(okData(analyzeText(nested([noAmount, shopee.beta, shopee.gammashop7], false)))), shopeeExpected);
  assert.deepEqual(shopeeTotals(okData(analyzeText(nested([shopee.sunnyshop, shopee.beta, shopee.gammashop7], true)))), shopeeExpected);
  // Split answers: the same store is worked out, not dropped with its items.
  const data = okData(analyzeText([noAmount, shopee.beta, shopee.gammashop7].map((order) => shopeeJson(order)).join('\n')));
  assert.deepEqual(shopeeTotals(data), shopeeExpected);
  assert.equal(data.partialStores, undefined);
});

test('a store that cannot be worked out at all is still flagged, and a null order_discount falls back to receipt_discount', () => {
  const unreadable = JSON.stringify({ type: 'expense', vendor: 'sunnyshop', amount: null, receipt_summary: { payment_total: null }, items: shopee.sunnyshop.items });
  const nested = JSON.stringify({ type: 'expense', date: '2026-12-10', amount: null, category_id: 'hh_food', confidence: 0.9, items: [...shopee.beta.items, ...shopee.gammashop7.items],
    stores: [JSON.parse(unreadable), { store_name: 'Beta Official Shop', receipt_summary: shopee.beta.summary }, { store_name: 'gammashop7', receipt_summary: shopee.gammashop7.summary }] });
  const data = okData(analyzeText(nested));
  assert.equal(data.partialStores, true);
  assert.equal(data.amount, 1503);
  const mixed = { ...shopee.sunnyshop, summary: { ...shopee.sunnyshop.summary, order_discount: null as unknown as string, receipt_discount: '285' } as typeof shopee.sunnyshop.summary };
  assert.deepEqual(shopeeTotals(okData(analyzeText([mixed, shopee.beta, shopee.gammashop7].map((order) => shopeeJson(order)).join('\n')))), shopeeExpected);
  // An amount written with a thousands separator is read, whatever the shape.
  const merged = { amount: '2,046', vendor: 'sunnyshop / Beta Official Shop / gammashop7', summary: { item_subtotal: '2998', order_discount: '1038', shipping_fee: '306', shipping_discount: '220', payment_total: '2,046' },
    items: [...shopee.sunnyshop.items, ...shopee.beta.items, ...shopee.gammashop7.items] };
  assert.deepEqual(shopeeTotals(okData(analyzeText(shopeeJson(merged as unknown as typeof shopee.beta)))), shopeeExpected);
});
