import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import '../helpers/playwright-browsers.ts';
import { chromium } from 'playwright';
import { loadAppsScript } from '../helpers/apps-script-env.ts';
import { addWorkshop } from '../helpers/workshop.ts';
import { FakeSpreadsheet, createSheetsService, createSpreadsheetApp } from '../helpers/fake-spreadsheet.ts';
import type { Page } from 'playwright';
import { clientI18nHtml } from '../helpers/client-i18n.ts';
const ui = path.resolve(import.meta.dirname, '../../dist/ui');
function bootstrapResponseFromServer(options: { withoutShippingMetadata?: boolean } = {}) {
  const spreadsheet = new FakeSpreadsheet();
  const globals = {
    SpreadsheetApp: createSpreadsheetApp(spreadsheet), Sheets: createSheetsService(spreadsheet),
    Session: { getActiveUser: () => ({ getEmail: () => 'owner@example.com' }) },
    Utilities: { formatDate: () => '2026-09-17T12:00:00+07:00' }
  };
  const files = ['Config.js', 'SheetRepo.js', 'ApiResponse.js', 'AuthService.js', 'MasterService.js', 'GeneralSettings.js', 'AiProviders.js', 'AiProviderAnthropic.js', 'AiProviderGemini.js', 'AiProviderOpenAiCompat.js']
    .map(name => path.resolve(import.meta.dirname, '../../dist', name));
  const context = loadAppsScript(files, globals);
  context.initializeSheets_();
  addWorkshop(context);
  if (options.withoutShippingMetadata) {
    context.updateRow_('categories', 'ws_packaging', { nameEn: '', keywords: '' });
  }
  return JSON.parse(JSON.stringify(context.getBootstrap()));
}

function bootstrapCategoriesFromServer() {
  return bootstrapResponseFromServer().data.categories;
}

async function withApp(run: (page: Page) => Promise<unknown>) {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(fs.readFileSync(path.join(ui, 'index.html'), 'utf8').replace(/<\?!=.*?\?>/g, ''));
    await page.addScriptTag({ content: clientI18nHtml.replace(/<\/?script>/g, '') });
    for (const name of ['app', 'receipt', 'settings', 'profit-loss']) {
      await page.addScriptTag({ content: fs.readFileSync(path.join(ui, name + '.html'), 'utf8').replace(/<\/?script>/g, '') });
    }
    await page.evaluate(() => {
      crypto.randomUUID = () => '123e4567-e89b-42d3-a456-426614174000';
      // Cast: a partial fixture with only the fields this test reads.
      bootstrapData = ({ user: { role: 'owner' }, businesses: [{ id: 'household', nameTh: 'บ้าน' }, { id: 'workshop', nameTh: 'งานฝีมือ' }], categories: [{ id: 'hh_food', businessId: 'household', type: 'expense', nameTh: 'อาหาร' }, { id: 'ws_materials', businessId: 'workshop', type: 'expense', nameTh: 'วัตถุดิบ' }] } as unknown as typeof bootstrapData);
    });
    await run(page);
  } finally { await browser.close(); }
}

test('editing a receipt sends shipping choices without uploading its image again', () => withApp(async page => {
  const result = await page.evaluate(async () => {
    // Cast: a partial fixture with only the fields this test reads.
    showManualForm(({ id: 'saved', updatedAt: 'version', businessId: 'household', categoryId: 'hh_food', type: 'expense', date: '2026-09-10', amount: 281 } as unknown as Parameters<typeof showManualForm>[0]));
    receiptImageState = { existingReceiptId: 'receipt', detailState: createReceiptDetailState({
      receiptSummary: { paymentTotalSatang: 28100, orderDiscountSatang: 7800, shippingFeeSatang: 7700, shippingDiscountSatang: 3800, couponScope: 'all_products', paymentStatus: 'confirmed' },
      shippingAllocation: { version: 1, categoryByBusiness: { household: 'hh_shipping' }, zeroBasisBusinessId: '' },
      items: [{ name: 'Shop', businessId: 'household', categoryId: 'hh_food', finalAmountSatang: 32000 }]
    }, 'household') };
    let request: { name: string; args: [string, TransactionPatch] } | undefined;
    // Cast: a test double that implements only what this test calls.
    apiRequest = (async (name: keyof ClientApi, args?: unknown[]) => { request = ({ name, args } as unknown as typeof request); return { ok: false, error: { code: 'NETWORK_ERROR' } }; }) as unknown as typeof apiRequest;
    await submitManualForm({ preventDefault() {} });
    return request;
  });
  assert.equal(result!.name, 'updateTransaction');
  assert.deepEqual(result!.args[1].shippingAllocation, { version: 1, categoryByBusiness: { household: 'hh_shipping' }, zeroBasisBusinessId: '' });
  assert.equal(result!.args[1].image, undefined);
  assert.equal((result!.args[1] as TransactionPatch & { inputMethod?: unknown }).inputMethod, undefined);
}));

test('failed settings refresh does not repaint stale AI settings', () => withApp(async page => {
  const value = await page.evaluate(async () => {
    // Cast: a partial fixture with only the fields this test reads.
    appState.adminData = ({ anthropicSettings: { model: 'stale-model' } } as unknown as typeof appState.adminData);
    document.getElementById('anthropic-current-model')!.textContent = 'visible-model';
    // Cast: a test double that implements only what this test calls.
    apiRequest = ((async () => ({ ok: false, error: { message: 'ไม่สามารถเชื่อมต่อได้' } }) as unknown as typeof apiRequest) as unknown as typeof apiRequest);
    await loadSettings();
    return document.getElementById('anthropic-current-model')!.textContent;
  });
  assert.equal(value, 'visible-model');
}));

test('order discount input reconciles once and keeps both aliases consistent', () => withApp(async page => {
  const value = await page.evaluate(() => {
    showManualForm(null);
    receiptImageState = { detailState: createReceiptDetailState({ receiptSummary: { paymentTotalSatang: 900, orderDiscountSatang: 0 }, items: [{ name: 'A', businessId: 'household', categoryId: 'hh_food', finalAmountSatang: 1000 }] }, 'household') };
    renderReceiptDetails();
    const label = Array.from(document.querySelectorAll('#receipt-summary-fields label')).find(node => node.textContent.startsWith('ส่วนลดคำสั่งซื้อ'));
    let calls = 0;
    const original = renderReceiptReconciliation;
    renderReceiptReconciliation = () => { calls += 1; original(); };
    label!.querySelector('input')!.value = '1.00';
    label!.querySelector('input')!.dispatchEvent(new Event('input'));
    return { calls, summary: receiptImageState.detailState!.receiptSummary };
  });
  assert.equal(value.calls, 1);
  assert.equal(value.summary.orderDiscountSatang, 100);
  assert.equal(value.summary.receiptDiscountSatang, 100);
}));

test('coupon and tax confirmations update state and zero-basis shipping exposes the chosen ledger category', () => withApp(async page => {
  const result = await page.evaluate(() => {
    showManualForm(null);
    receiptImageState = { detailState: createReceiptDetailState({ receiptSummary: {
      paymentTotalSatang: 500, orderDiscountSatang: 1000, shippingFeeSatang: 500, shippingDiscountSatang: 0,
      receiptTaxSatang: 0, receiptTaxMode: 'exclusive', receiptTaxScope: 'unknown', couponScope: 'unknown', paymentStatus: 'confirmed'
    }, items: [{ name: 'A', businessId: 'household', categoryId: 'hh_food', finalAmountSatang: 1000, orderDiscountEligible: false }] }, 'household') };
    renderReceiptDetails();
    const coupon = document.getElementById('receipt-couponScope'); (coupon! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value = 'all_products'; coupon!.dispatchEvent(new Event('change'));
    const tax = document.getElementById('receipt-receiptTaxScope');
    if (tax) { (tax as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value = 'products_only'; tax.dispatchEvent(new Event('change')); }
    const zero = document.getElementById('receipt-zero-basis-business');
    if (zero) { (zero as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value = 'workshop'; zero.dispatchEvent(new Event('change')); }
    const category = document.querySelector('[data-shipping-business-id="workshop"]');
    if (category) { (category as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value = 'ws_materials'; category.dispatchEvent(new Event('change')); }
    return { eligible: receiptImageState.detailState!.items[0].orderDiscountEligible,
      taxScope: receiptImageState.detailState!.receiptSummary.receiptTaxScope,
      categoryVisible: Boolean(category), valid: validateReceiptDetailState(receiptImageState!.detailState!).valid };
  });
  assert.deepEqual(result, { eligible: true, taxScope: 'products_only', categoryVisible: true, valid: true });
}));

test('changing the discount to the full product amount reveals zero-basis selection immediately', () => withApp(async page => {
  const result = await page.evaluate(() => {
    showManualForm(null);
    receiptImageState = { detailState: createReceiptDetailState({ receiptSummary: {
      paymentTotalSatang: 500, orderDiscountSatang: 0, shippingFeeSatang: 500, shippingDiscountSatang: 0, couponScope: 'all_products'
    }, items: [{ name: 'A', businessId: 'household', categoryId: 'hh_food', finalAmountSatang: 1000 }] }, 'household') };
    renderReceiptDetails();
    const label = Array.from(document.querySelectorAll('#receipt-summary-fields label')).find(node => node.textContent.startsWith('ส่วนลดคำสั่งซื้อ'));
    const input = label!.querySelector('input'); input!.value = '10.00'; input!.dispatchEvent(new Event('input'));
    return Boolean(document.getElementById('receipt-zero-basis-business'));
  });
  assert.equal(result, true);
}));

test('editing a legacy coupon target opts into the explicit order contract', () => withApp(async page => {
  const result = await page.evaluate(() => {
    showManualForm(null);
    receiptImageState = { detailState: receiptStateFromSavedDetail(({ receipt: {
      paymentTotalSatang: 100, receiptDiscountSatang: 100, receiptTaxSatang: 0, receiptTaxMode: 'none', roundingSatang: 0
    }, items: [{ name: 'A', businessId: 'household', categoryId: 'hh_food', finalAmountSatang: 100 },
      // Cast: a partial fixture with only the fields this test reads.
      { name: 'B', businessId: 'workshop', categoryId: 'ws_materials', finalAmountSatang: 100 }] } as unknown as Parameters<typeof receiptStateFromSavedDetail>[0]), 'household') };
    renderReceiptDetails();
    const control = document.querySelectorAll('.receipt-item-options input')[2];
    (control as HTMLInputElement).checked = false; control.dispatchEvent(new Event('change'));
    // Cast: a partial fixture with only the fields this test reads.
    return attachReceiptDetails(({} as unknown as Parameters<typeof attachReceiptDetails>[0]), receiptImageState.detailState);
  });
  assert.equal(result.receiptSummary!.couponScope, 'selected_products');
  assert.equal(result.receiptSummary!.orderDiscountSatang, 100);
  assert.deepEqual(result.items!.map((item: ReceiptLineItem) => item.orderDiscountEligible), [true, false]);
}));

test('new manual form clears a canceled receipt and its old errors', () => withApp(async page => {
  const state = await page.evaluate(() => {
    receiptImageState = { base64: 'old', previewUrl: 'old' };
    document.getElementById('form-errors')!.textContent = 'old error';
    showManualForm(null);
    return { image: receiptImageState, hidden: document.getElementById('form-errors')!.hidden };
  });
  assert.deepEqual(state, { image: null, hidden: true });
}));

test('a late receipt detail response cannot overwrite a newer form', () => withApp(async page => {
  const state = await page.evaluate(async () => {
    let resolveDetail;
    apiRequest = () => new Promise(resolve => { resolveDetail = resolve; });
    // Cast: a partial fixture with only the fields this test reads.
    const old = showTransactionForm(({ id: 'old', receiptUrl: 'https://example.com/image', businessId: 'household', type: 'expense', date: '2026-09-10', amount: 1 } as unknown as Parameters<typeof showTransactionForm>[0]));
    showManualForm(null);
    resolveDetail!({ ok: true, data: { receipt: { id: 'old', paymentTotalSatang: 100 }, items: [] } });
    await old;
    return { image: receiptImageState, editing: editingTransaction, amount: formValue('form-amount') };
  });
  assert.deepEqual(state, { image: null, editing: null, amount: '' });
}));

test('transport failure becomes a handled API error rather than a rejected promise', () => withApp(async page => {
  const result = await page.evaluate(async () => {
    let fail: (error: Error) => void;
    const run = { withSuccessHandler() { return run; }, withFailureHandler(callback: (error: Error) => void) { fail = callback; return run; }, getBootstrap() { fail(new Error('network')); } };
    // Cast: a test double that implements only what this test calls.
    window.google = { script: { run: run as unknown as GoogleScriptRun } };
    try { return await apiRequest('getBootstrap'); } catch (_) { return { rejected: true }; }
  });
  assert.equal((result as ApiFailure).ok, false);
  assert.equal((result as ApiFailure).error.code, 'NETWORK_ERROR');
}));

test('authorization failure is distinguished without exposing the provider error', () => withApp(async page => {
  const result = await page.evaluate(async () => {
    let fail: (error: Error) => void;
    const run = { withSuccessHandler() { return run; }, withFailureHandler(callback: (error: Error) => void) { fail = callback; return run; }, getBootstrap() { fail(new Error('Authorization is required to perform that action for secret@example.com')); } };
    // Cast: a test double that implements only what this test calls.
    window.google = { script: { run: run as unknown as GoogleScriptRun } };
    return apiRequest('getBootstrap');
  });
  assert.equal((result as ApiFailure).error.code, 'AUTHORIZATION_REQUIRED');
  assert.equal((result as ApiFailure).error.message.includes('secret@example.com'), false);
}));

test('bootstrap failure hides unusable actions and provides one safe retry', () => withApp(async page => {
  const state = await page.evaluate(async () => {
    // Cast: a test double that implements only what this test calls.
    apiRequest = ((async () => ({ ok:false,error:{code:'DATA_ACCESS_DENIED',message:'บัญชีนี้ไม่มีสิทธิ์เข้าถึงข้อมูล กรุณาติดต่อเจ้าของ'} }) as unknown as typeof apiRequest) as unknown as typeof apiRequest);
    await startApp();
    return {
      dashboardHidden:document.getElementById('dashboard')!.hidden,
      addHidden:document.getElementById('add-transaction')!.hidden,
      retryLabels:Array.from(document.querySelectorAll('#status button')).map(button => button.textContent),
      message:document.getElementById('status')!.childNodes[0].textContent
    };
  });
  assert.deepEqual(state, { dashboardHidden:true,addHidden:true,retryLabels:['ลองอีกครั้ง'],message:'บัญชีนี้ไม่มีสิทธิ์เข้าถึงข้อมูล กรุณาติดต่อเจ้าของ' });
}));

test('analysis from a discarded image does not attach to the next receipt', () => withApp(async page => {
  const result = await page.evaluate(async () => {
    let resolveAnalysis;
    apiRequest = () => new Promise(resolve => { resolveAnalysis = resolve; });
    receiptImageState = { base64: 'old', mimeType: 'image/jpeg' };
    const pending = analyzeSelectedReceipt();
    clearReceiptImage();
    receiptImageState = { base64: 'new', mimeType: 'image/jpeg' };
    resolveAnalysis!({ ok: true, data: { type: 'expense', amount: 999, categoryId: 'hh_food' } });
    await pending;
    return { base64: receiptImageState.base64, analysis: receiptImageState.analysis || null };
  });
  assert.deepEqual(result, { base64: 'new', analysis: null });
}));

test('pending analysis does not overwrite receipt detail edits', () => withApp(async page => {
  const result = await page.evaluate(async () => {
    showManualForm(null);
    receiptImageState = { base64: 'old', mimeType: 'image/jpeg', analysis: { confidence: 0.8 },
      detailState: createReceiptDetailState({ receiptSummary: {
        paymentTotalSatang: 10000, orderDiscountSatang: 0, shippingFeeSatang: 0,
        shippingDiscountSatang: 0, couponScope: 'none', paymentStatus: 'confirmed'
      }, items: [{ name: 'Original', businessId: 'household', categoryId: 'hh_food', finalAmountSatang: 10000 }] }, 'household') };
    receiptImageState.detailEditVersion = typeof receiptEditVersion === 'number' ? receiptEditVersion : 0;
    renderReceiptDetails();
    let resolveAnalysis;
    apiRequest = () => new Promise(resolve => { resolveAnalysis = resolve; });
    const pending = analyzeSelectedReceipt();
    const name = document.querySelector('.receipt-item [data-receipt-field="name"]');
    (name! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value = 'Manual correction'; name!.dispatchEvent(new Event('input'));
    resolveAnalysis!({ ok: true, data: { type: 'expense', date: null, amount: 100, vendor: '', categoryId: 'hh_food',
      receiptSummary: { paymentTotalSatang: 10000 },
      items: [{ name: 'AI old result', businessId: 'household', categoryId: 'hh_food', finalAmountSatang: 10000 }] } });
    await pending;
    return { name: receiptImageState.detailState!.items[0].name, analysisName: receiptImageState.analysis!.items && receiptImageState.analysis!.items[0].name };
  });
  assert.deepEqual(result, { name: 'Manual correction', analysisName: undefined });
}));

test('shipping amount input applies and clears the unique category in the rendered flow', () => withApp(async page => {
  const result = await page.evaluate(() => {
    showManualForm(null);
    bootstrapData!.categories.push({ id: 'hh_shipping', businessId: 'household', type: 'expense',
      // Cast: a partial fixture with only the fields this test reads.
      nameTh: 'Shipping', nameEn: 'Shipping', active: true } as unknown as Bootstrap["categories"][number]);
    receiptImageState = { detailState: createReceiptDetailState({ receiptSummary: {
      paymentTotalSatang: 10000, orderDiscountSatang: 0, shippingFeeSatang: 500,
      shippingDiscountSatang: 500, couponScope: 'none', paymentStatus: 'confirmed'
    }, items: [{ name: 'A', businessId: 'household', categoryId: 'hh_food', finalAmountSatang: 10000,
      shippingEligible: true }] }, 'household') };
    renderReceiptDetails();
    const discount = document.querySelector('[data-receipt-field="receiptSummary.shippingDiscountSatang"]');
    (discount! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value = '0.00'; discount!.dispatchEvent(new Event('input'));
    const positive = { visible: Boolean(document.querySelector('[data-shipping-business-id="household"]')),
      category: receiptImageState.detailState!.shippingAllocation.categoryByBusiness.household || '' };
    (discount! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value = '5.00'; discount!.dispatchEvent(new Event('input'));
    return { positive, free: {
      visible: Boolean(document.querySelector('[data-shipping-business-id="household"]')),
      categories: Object.keys(receiptImageState.detailState!.shippingAllocation.categoryByBusiness)
    } };
  });
  assert.deepEqual(result, { positive: { visible: true, category: 'hh_shipping' },
    free: { visible: false, categories: [] } });
}));

test('server bootstrap metadata auto-selects the unique compound shipping category without opening details', () => withApp(async page => {
  const categories = bootstrapCategoriesFromServer();
  const results = [];
  for (const width of [375, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    results.push(await page.evaluate((serverCategories) => {
      showManualForm(null);
      (document.getElementById('form-business')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value = 'workshop';
      (document.getElementById('form-type')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value = 'expense';
      bootstrapData!.categories = serverCategories;
      receiptImageState = { detailState: createReceiptDetailState({ receiptSummary: {
        paymentTotalSatang: 19200, orderDiscountSatang: 0, shippingFeeSatang: 5400,
        shippingDiscountSatang: 0, receiptTaxSatang: 0, receiptTaxMode: 'none', roundingSatang: 0,
        couponScope: 'none', paymentStatus: 'confirmed'
      }, items: [{ name: 'Feed', quantity: 2, unitPriceSatang: 6900, finalAmountSatang: 13800,
        businessId: 'workshop', categoryId: 'ws_materials', shippingEligible: true }] }, 'workshop') };
      renderReceiptDetails();
      const validation = validateReceiptDetailState(receiptImageState.detailState!,
        { categories: bootstrapData!.categories, type: 'expense' });
      const shipping = document.querySelector('[data-shipping-business-id="workshop"]');
      return {
        category: shipping && (shipping as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value,
        advancedOpen: (document.getElementById('receipt-advanced')! as HTMLDialogElement).open,
        valid: validation.valid,
        total: calculateReceiptDetailState(receiptImageState.detailState!).calculatedTotalSatang,
        overflow: document.documentElement.scrollWidth > window.innerWidth
      };
    }, categories));
  }
  assert.deepEqual(results, Array(3).fill({ category: 'ws_packaging', advancedOpen: false,
    valid: true, total: 19200, overflow: false }));
}));

test('real bootstrap and Thai-only boundary reach unopened save with the unique shipping category', () => withApp(async page => {
  const bootstrapScenarios = [
    bootstrapResponseFromServer(),
    bootstrapResponseFromServer({ withoutShippingMetadata: true })
  ];
  const analyses = [
    { amount: 97, product: 7900, orderDiscount: 2000, shipping: 3800, quantity: 1, unitPrice: 7900, width: 375 },
    { amount: 192, product: 13800, orderDiscount: 0, shipping: 5400, quantity: 2, unitPrice: 6900, width: 1280 }
  ];
  const results = [];

  for (const bootstrap of bootstrapScenarios) {
    for (const values of analyses) {
      await page.setViewportSize({ width: values.width, height: 900 });
      results.push(await page.evaluate(async ({ serverBootstrap, order }) => {
      const calls: { name: string; args: [TransactionPayload] }[] = [];
      apiRequest = async (name, args) => {
        calls.push({ name, args } as (typeof calls)[number]);
        if (name === 'getBootstrap') return serverBootstrap;
        if (name === 'analyzeReceipt') return { ok: true, data: {
          type: 'expense', date: '2026-09-17', amount: order.amount, vendor: 'Test shop',
          categoryId: 'ws_materials', confidence: 0.9,
          receiptSummary: { paymentTotalSatang: order.amount * 100,
            orderDiscountSatang: order.orderDiscount, receiptDiscountSatang: order.orderDiscount,
            shippingFeeSatang: order.shipping, shippingDiscountSatang: 0,
            receiptTaxSatang: 0, receiptTaxMode: 'none', receiptTaxScope: 'products_only',
            roundingSatang: 0, couponScope: order.orderDiscount ? 'all_products' : 'none',
            paymentStatus: 'confirmed' },
          items: [{ name: 'Product', quantity: order.quantity, unitPriceSatang: order.unitPrice,
            baseAmountSatang: order.product, discountSatang: 0, taxSatang: 0, taxMode: 'none',
            finalAmountSatang: order.product, businessId: 'workshop', categoryId: 'ws_materials',
            orderDiscountEligible: Boolean(order.orderDiscount), shippingEligible: true, source: 'ai' }]
        } };
        if (name === 'createTransaction') return { ok: false, error: { code: 'NETWORK_ERROR' } };
        return { ok: false, error: { code: 'TEST_ONLY' } };
      };
      // Cast: a test double that implements only what this test calls.
      dashboardRequestController.request = (async () => {}) as unknown as typeof dashboardRequestController.request;
      await startApp();
      showManualForm(null);
      (document.getElementById('form-payment')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value = 'cash';
      (document.getElementById('form-business')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value = 'workshop';
      refreshFormCategories();
      preprocessReceiptImage = async () => ({ base64: 'fixture', mimeType: 'image/jpeg', previewUrl: '' });
      initializeReceiptUi();
      const transfer = new DataTransfer();
      transfer.items.add(new File(['fixture'], 'receipt.jpg', { type: 'image/jpeg' }));
      const input = document.getElementById('receipt-file');
      (input! as HTMLInputElement).files = transfer.files;
      input!.dispatchEvent(new Event('change'));
      await new Promise(resolve => setTimeout(resolve, 0));
      await analyzeSelectedReceipt();
      const beforeSave = {
        advancedOpen: (document.getElementById('receipt-advanced')! as HTMLDialogElement).open,
        shippingCategory: receiptImageState!.detailState!.shippingAllocation.categoryByBusiness.workshop || '',
        total: calculateReceiptDetailState(receiptImageState!.detailState!).calculatedTotalSatang
      };
      await submitManualForm({ preventDefault() {} });
      const save = calls.find(call => call.name === 'createTransaction');
      return { beforeSave, payload: save && save.args[0],
        advancedOpenAfterSave: (document.getElementById('receipt-advanced')! as HTMLDialogElement).open,
        overflow: document.documentElement.scrollWidth > window.innerWidth };
      }, { serverBootstrap: bootstrap, order: values }));
    }
  }

  assert.deepEqual(results.map(result => result.beforeSave), [
    { advancedOpen: false, shippingCategory: 'ws_packaging', total: 9700 },
    { advancedOpen: false, shippingCategory: 'ws_packaging', total: 19200 },
    { advancedOpen: false, shippingCategory: 'ws_packaging', total: 9700 },
    { advancedOpen: false, shippingCategory: 'ws_packaging', total: 19200 }
  ]);
  assert.deepEqual(results.map(result => ({ amount: result.payload && result.payload.amount,
    shipping: result.payload && result.payload.shippingAllocation!.categoryByBusiness!.workshop,
    orderDiscount: result.payload && result.payload.receiptSummary!.orderDiscountSatang,
    shippingFee: result.payload && result.payload.receiptSummary!.shippingFeeSatang,
    quantity: result.payload && result.payload.items![0].quantity,
    unitPrice: result.payload && result.payload.items![0].unitPriceSatang,
    productTotal: result.payload && result.payload.items![0].finalAmountSatang,
    advancedOpenAfterSave: result.advancedOpenAfterSave, overflow: result.overflow })), [
    { amount: 97, shipping: 'ws_packaging', orderDiscount: 2000, shippingFee: 3800,
      quantity: 1, unitPrice: 7900, productTotal: 7900, advancedOpenAfterSave: false, overflow: false },
    { amount: 192, shipping: 'ws_packaging', orderDiscount: 0, shippingFee: 5400,
      quantity: 2, unitPrice: 6900, productTotal: 13800, advancedOpenAfterSave: false, overflow: false },
    { amount: 97, shipping: 'ws_packaging', orderDiscount: 2000, shippingFee: 3800,
      quantity: 1, unitPrice: 7900, productTotal: 7900, advancedOpenAfterSave: false, overflow: false },
    { amount: 192, shipping: 'ws_packaging', orderDiscount: 0, shippingFee: 5400,
      quantity: 2, unitPrice: 6900, productTotal: 13800, advancedOpenAfterSave: false, overflow: false }
  ]);
}));

test('ambiguous shipping categories fall back to the first active category without an other category', () => withApp(async page => {
  const result = await page.evaluate(() => {
    showManualForm(null);
    (document.getElementById('form-business')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value = 'workshop';
    (document.getElementById('form-type')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value = 'expense';
    bootstrapData!.categories = bootstrapData!.categories.concat([
      { id: 'ship_a', businessId: 'workshop', type: 'expense', nameEn: 'Shipping' } as Bootstrap["categories"][number],
      { id: 'ship_b', businessId: 'workshop', type: 'expense', nameEn: 'Delivery' } as Bootstrap["categories"][number]
    ]);
    receiptImageState = { detailState: createReceiptDetailState({ receiptSummary: {
      paymentTotalSatang: 19200, orderDiscountSatang: 0, shippingFeeSatang: 5400,
      shippingDiscountSatang: 0, receiptTaxSatang: 0, receiptTaxMode: 'none', roundingSatang: 0,
      couponScope: 'none', paymentStatus: 'confirmed'
    }, items: [{ name: 'Feed', finalAmountSatang: 13800, businessId: 'workshop',
      categoryId: 'ws_materials', shippingEligible: true }] }, 'workshop') };
    renderReceiptDetails();
    const validation = validateReceiptDetailState(receiptImageState.detailState!,
      { categories: bootstrapData!.categories, type: 'expense' });
    renderReceiptFieldErrors(validation.errors);
    return { open: (document.getElementById('receipt-advanced')! as HTMLDialogElement).open, valid: validation.valid,
      selected: receiptImageState.detailState!.shippingAllocation.categoryByBusiness.workshop || '' };
  });
  assert.deepEqual(result, { open: false, valid: true, selected: 'ws_materials' });
}));

test('image conversion ignores out-of-order selections and completion after removal', () => withApp(async page => {
  const result = await page.evaluate(async () => {
    const pending: Record<string, (value: object) => void> = {};
    preprocessReceiptImage = (file: File) => new Promise(resolve => { pending[file.name] = resolve as (value: object) => void; });
    initializeReceiptUi();
    const input = document.getElementById('receipt-file');
    const select = (name: string) => { const transfer = new DataTransfer(); transfer.items.add(new File(['x'], name, { type: 'image/jpeg' })); (input! as HTMLInputElement).files = transfer.files; input!.dispatchEvent(new Event('change')); };
    // With no image attached, a later pick wins over an earlier one still converting.
    receiptImageState = null;
    select('A');
    const clearedOnStart = receiptImageState === null;
    select('B');
    pending.B({ base64: 'B', previewUrl: '' }); await Promise.resolve();
    pending.A({ base64: 'A', previewUrl: '' }); await Promise.resolve();
    const latest = receiptImageState!.base64;
    select('C'); clearReceiptImage();
    pending.C({ base64: 'C', previewUrl: '' }); await Promise.resolve();
    return { clearedOnStart, latest, removed: receiptImageState === null };
  });
  assert.deepEqual(result, { clearedOnStart: true, latest: 'B', removed: true });
}));

test('failed category update is visible and does not reload as success', () => withApp(async page => {
  const result = await page.evaluate(async () => {
    let reloads = 0;
    // Cast: a test double that implements only what this test calls.
    loadSettings = (() => { reloads += 1; }) as unknown as typeof loadSettings;
    // Cast: a test double that implements only what this test calls.
    apiRequest = ((async () => ({ ok: false, error: { message: 'ไม่มีสิทธิ์' } }) as unknown as typeof apiRequest) as unknown as typeof apiRequest);
    // Cast: a partial fixture with only the fields this test reads.
    renderCategorySettings(({ businesses: bootstrapData!.businesses.map((item: object) => Object.assign({ active: true }, item)), categories: [{ id: 'hh_food', businessId: 'household', nameTh: 'อาหาร', nameEn: 'Food', keywords: 'market', type: 'expense', sortOrder: 1, active: true }] } as unknown as Parameters<typeof renderCategorySettings>[0]));
    (document.querySelector('#category-settings-list button')! as HTMLElement).click();
    (document.getElementById('category-editor-name-th')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value = 'changed';
    // Cast: a fake event that implements only what this test calls.
    await submitCategory(({ preventDefault() {} } as unknown as Parameters<typeof submitCategory>[0]));
    return { reloads, message: document.getElementById('category-editor-status')!.textContent, value: (document.getElementById('category-editor-name-th')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value };
  });
  assert.equal(result.reloads, 0);
  assert.equal(result.message, 'ไม่มีสิทธิ์');
  assert.equal(result.value, 'changed');
}));

test('business selection in transaction screen loads the selected ledger, not dashboard', () => withApp(async page => {
  const requests = await page.evaluate(async () => {
    const requests: { name: string; args: [ListTransactionsParams] }[] = [];
    // Cast: a test double that implements only what this test calls.
    apiRequest = (async (name: keyof ClientApi, args?: unknown[]) => { requests.push({ name, args } as (typeof requests)[number]); return { ok: true, data: { items: [], total: 0, summary: { income: 0, expense: 0, net: 0 } } }; }) as unknown as typeof apiRequest;
    appState.screen = 'transactions';
    renderTabs();
    (document.querySelectorAll('#business-tabs button')[2] as HTMLElement).click();
    await Promise.resolve();
    return requests;
  });
  assert.equal(requests[0]?.name, 'listTransactions');
  assert.equal(requests[0].args[0].businessId, 'workshop');
}));

test('transaction category filter and next page expose records beyond the first fifty', () => withApp(async page => {
  await page.evaluate(() => {
    window.listQueries = [];
    // Cast: a test double that implements only what this test calls.
    apiRequest = (async (name: keyof ClientApi, args?: unknown[]) => { listQueries.push(args![0] as ListTransactionsParams); return { ok: true, data: { items: [{ id: String((args![0] as ListTransactionsParams).offset), date: '2026-09-10', amount: 1, type: 'expense' }], total: 51, summary: { income: 0, expense: 51, net: -51 } } }; }) as unknown as typeof apiRequest;
    showScreen('transactions');
  });
  await page.waitForFunction(() => document.querySelector('#transaction-list .transaction-row'));
  assert.equal(await page.locator('#filter-category option').count(), 3);
  assert.equal(await page.locator('#transactions-next').count(), 1);
  await page.locator('#transactions-next').click();
  await page.waitForFunction(() => listQueries.length === 2);
  assert.equal(await page.evaluate(() => listQueries[1].offset), 50);
}));

test('adding a receipt while editing a transaction without one sends the new image', () => withApp(async page => {
  const result = await page.evaluate(async () => {
    // Cast: a partial fixture with only the fields this test reads.
    showManualForm(({ id: 'saved', updatedAt: 'version', businessId: 'household', categoryId: 'hh_food', type: 'expense', date: '2026-09-10', amount: 320 } as unknown as Parameters<typeof showManualForm>[0]));
    receiptImageState = { base64: 'new-image', mimeType: 'image/jpeg', previewUrl: 'data:,', analysis: { confidence: 0.9, model: 'gemini:test' }, detailState: createReceiptDetailState({
      receiptSummary: { paymentTotalSatang: 32000, paymentStatus: 'confirmed' },
      items: [{ name: 'Bread', businessId: 'household', categoryId: 'hh_food', finalAmountSatang: 32000 }]
    }, 'household') };
    let request: { name: string; args: [string, TransactionPatch] } | undefined;
    // Cast: a test double that implements only what this test calls.
    apiRequest = (async (name: keyof ClientApi, args?: unknown[]) => { request = ({ name, args } as unknown as typeof request); return { ok: false, error: { code: 'NETWORK_ERROR' } }; }) as unknown as typeof apiRequest;
    await submitManualForm({ preventDefault() {} });
    return request;
  });
  assert.equal(result!.name, 'updateTransaction');
  assert.deepEqual(result!.args[1].image, { base64: 'new-image', mimeType: 'image/jpeg' });
  assert.equal(result!.args[1].aiModel, 'gemini:test');
  assert.equal(result!.args[1].items!.length, 1);
  assert.equal((result!.args[1] as TransactionPatch & { inputMethod?: unknown }).inputMethod, undefined);
}));

async function autoAnalyzeSetup(page: Page, businessId: string) {
  await page.evaluate(id => {
    appState.businessId = id; showManualForm(null); initializeReceiptUi();
    preprocessReceiptImage = async (file: File) => ({ base64: file.name, mimeType: 'image/jpeg', previewUrl: 'data:image/jpeg;base64,' + file.name });
    window.calls = []; window.resolvers = {};
    // window.calls holds the analysed images here (their base64 joined with +), not { name, args } entries.
    // Cast: window.calls is typed for other tests; in this test it collects strings (the base64 of the analysed images, joined with +).
    apiRequest = ((name: keyof ClientApi, args?: unknown[]) => { const key = (args![0] as AnalyzeReceiptPayload).images ? (args![0] as AnalyzeReceiptPayload).images!.map((image: ReceiptImage) => image.base64).join('+') : (args![0] as AnalyzeReceiptPayload).base64!; (calls as unknown as string[]).push(key); return new Promise(resolve => { resolvers[key] = resolve; }); }) as unknown as typeof apiRequest;
    // Cast: a partial fixture with only the fields this test reads.
    window.select = (name: string) => selectReceiptImage(({ files: [{ name }] } as unknown as Parameters<typeof selectReceiptImage>[0]));
    window.okResult = amount => ({ ok: true, data: { type: 'expense', date: '2026-10-01', amount, vendor: 'Shop', categoryId: 'hh_food' } });
    window.button = () => { const b = document.getElementById('receipt-analyze'); return { hidden: b!.hidden, disabled: (b! as HTMLButtonElement | HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).disabled, text: b!.textContent }; };
  }, businessId);
}

test('selecting a receipt image starts analysis once and fills the form without saving', () => withApp(async page => {
  await autoAnalyzeSetup(page, 'household');
  const result = await page.evaluate(async () => {
    await select('a');
    const during = button();
    const hintHidden = document.getElementById('receipt-business-hint')!.hidden;
    await analyzeSelectedReceipt();
    resolvers.a(okResult(123)); await new Promise(r => setTimeout(r));
    await analyzeSelectedReceipt();
    return { calls, during, after: button(), amount: formValue('form-amount'), vendor: formValue('form-vendor'), screen: document.getElementById('app')!.dataset.screen, hintHidden };
  });
  assert.deepEqual(result, { calls: ['a'], during: { hidden: false, disabled: true, text: 'กำลังวิเคราะห์ใบเสร็จ...' },
    after: { hidden: true, disabled: false, text: 'วิเคราะห์ใบเสร็จ' }, amount: '123', vendor: 'Shop', screen: 'form', hintHidden: true });
}));

test('adding an image during analysis keeps only the result for both images and its busy button', () => withApp(async page => {
  await autoAnalyzeSetup(page, 'household');
  const result = await page.evaluate(async () => {
    await select('old'); await select('new');
    resolvers.old(okResult(111)); await new Promise(r => setTimeout(r));
    const whileNewPending = button();
    resolvers['old+new'](okResult(222)); await new Promise(r => setTimeout(r));
    return { calls, whileNewPending, amount: formValue('form-amount') };
  });
  assert.deepEqual(result, { calls: ['old', 'old+new'], whileNewPending: { hidden: false, disabled: true, text: 'กำลังวิเคราะห์ใบเสร็จ...' }, amount: '222' });
}));

test('a failed analysis shows the error and the analyze button, which retries', () => withApp(async page => {
  await autoAnalyzeSetup(page, 'household');
  const result = await page.evaluate(async () => {
    await select('a');
    resolvers.a({ ok: false, error: { code: 'AI_FAILED', message: 'ไม่สามารถวิเคราะห์ใบเสร็จได้ กรุณากรอกข้อมูลเอง' } }); await new Promise(r => setTimeout(r));
    const failed = { button: button(), error: document.getElementById('form-errors')!.textContent };
    const retry = analyzeSelectedReceipt();
    resolvers.a(okResult(50)); await retry;
    return { calls, failed, after: button(), amount: formValue('form-amount') };
  });
  assert.deepEqual(result, { calls: ['a', 'a'], failed: { button: { hidden: false, disabled: false, text: 'วิเคราะห์ใบเสร็จ' },
    error: 'ไม่สามารถวิเคราะห์ใบเสร็จได้ กรุณากรอกข้อมูลเอง' }, after: { hidden: true, disabled: false, text: 'วิเคราะห์ใบเสร็จ' }, amount: '50' });
}));

test('changing the form during analysis is treated as a failure with the analyze button shown', () => withApp(async page => {
  await autoAnalyzeSetup(page, 'household');
  const result = await page.evaluate(async () => {
    await select('a');
    (document.getElementById('form-date')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value = '2026-01-01';
    resolvers.a(okResult(77)); await new Promise(r => setTimeout(r));
    return { button: button(), errorShown: !document.getElementById('form-errors')!.hidden, amount: formValue('form-amount') };
  });
  assert.deepEqual(result, { button: { hidden: false, disabled: false, text: 'วิเคราะห์ใบเสร็จ' }, errorShown: true, amount: '' });
}));

test('opening the form under ทั้งหมด selects the first account so the image analyzes at once', () => withApp(async page => {
  await autoAnalyzeSetup(page, 'ALL');
  const result = await page.evaluate(async () => {
    const hint = document.getElementById('receipt-business-hint');
    const business = formValue('form-business');
    await select('a');
    resolvers.a(okResult(10)); await new Promise(r => setTimeout(r));
    return { business, calls, hint: hint!.hidden ? null : hint!.textContent, amount: formValue('form-amount') };
  });
  assert.deepEqual(result, { business: 'household', calls: ['a'], hint: null, amount: '10' });
}));

test('with no active account the form shows the settings hint and cannot save', () => withApp(async page => {
  const result = await page.evaluate(() => {
    bootstrapData!.businesses = []; appState.businessId = 'ALL'; showManualForm(null);
    const business = document.getElementById('form-business');
    const options = Array.from((business! as HTMLSelectElement).options).map(option => ({ value: option.value, text: option.textContent, disabled: option.disabled }));
    return { options, selectDisabled: (business! as HTMLButtonElement | HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).disabled, saveDisabled: (document.getElementById('form-save')! as HTMLButtonElement | HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).disabled };
  });
  assert.deepEqual(result, { options: [{ value: '', text: 'กรุณาลงทะเบียนบัญชีในหน้าตั้งค่า', disabled: true }], selectDisabled: true, saveDisabled: true });
}));
