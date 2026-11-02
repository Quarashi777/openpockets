const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
process.env.PLAYWRIGHT_BROWSERS_PATH = '0';
const { chromium } = require('playwright');
const { loadAppsScript } = require('../helpers/apps-script-env');
const { addWorkshop } = require('../helpers/workshop');
const { FakeSpreadsheet, createSpreadsheetApp } = require('../helpers/fake-spreadsheet');
const ui = path.resolve(__dirname, '../../src/ui');

function bootstrapResponseFromServer(options = {}) {
  const spreadsheet = new FakeSpreadsheet();
  const globals = {
    SpreadsheetApp: createSpreadsheetApp(spreadsheet),
    Session: { getActiveUser: () => ({ getEmail: () => 'owner@example.com' }) },
    Utilities: { formatDate: () => '2026-09-17T12:00:00+07:00' }
  };
  const files = ['Config.gs', 'SheetRepo.gs', 'ApiResponse.gs', 'AuthService.gs', 'MasterService.gs', 'GeneralSettings.gs', 'AiProviders.gs', 'AiProviderAnthropic.gs', 'AiProviderGemini.gs', 'AiProviderOpenAiCompat.gs']
    .map(name => path.resolve(__dirname, '../../src', name));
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

async function withApp(run) {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(fs.readFileSync(path.join(ui, 'index.html'), 'utf8').replace(/<\?!=.*?\?>/g, ''));
    for (const name of ['app', 'receipt', 'settings', 'profit-loss']) {
      await page.addScriptTag({ content: fs.readFileSync(path.join(ui, name + '.html'), 'utf8').replace(/<\/?script>/g, '') });
    }
    await page.evaluate(() => {
      crypto.randomUUID = () => '123e4567-e89b-42d3-a456-426614174000';
      bootstrapData = { user: { role: 'owner' }, businesses: [{ id: 'household', nameTh: 'บ้าน' }, { id: 'workshop', nameTh: 'งานฝีมือ' }], categories: [{ id: 'hh_food', businessId: 'household', type: 'expense', nameTh: 'อาหาร' }, { id: 'ws_materials', businessId: 'workshop', type: 'expense', nameTh: 'วัตถุดิบ' }] };
    });
    await run(page);
  } finally { await browser.close(); }
}

test('editing a receipt sends shipping choices without uploading its image again', () => withApp(async page => {
  const result = await page.evaluate(async () => {
    showManualForm({ id: 'saved', updatedAt: 'version', businessId: 'household', categoryId: 'hh_food', type: 'expense', date: '2026-09-10', amount: 281 });
    receiptImageState = { existingReceiptId: 'receipt', detailState: createReceiptDetailState({
      receiptSummary: { paymentTotalSatang: 28100, orderDiscountSatang: 7800, shippingFeeSatang: 7700, shippingDiscountSatang: 3800, couponScope: 'all_products', paymentStatus: 'confirmed' },
      shippingAllocation: { version: 1, categoryByBusiness: { household: 'hh_shipping' }, zeroBasisBusinessId: '' },
      items: [{ name: 'Shop', businessId: 'household', categoryId: 'hh_food', finalAmountSatang: 32000 }]
    }, 'household') };
    let request;
    apiRequest = async (name, args) => { request = { name, args }; return { ok: false, error: { code: 'NETWORK_ERROR' } }; };
    await submitManualForm({ preventDefault() {} });
    return request;
  });
  assert.equal(result.name, 'updateTransaction');
  assert.deepEqual(result.args[1].shippingAllocation, { version: 1, categoryByBusiness: { household: 'hh_shipping' }, zeroBasisBusinessId: '' });
  assert.equal(result.args[1].image, undefined);
  assert.equal(result.args[1].inputMethod, undefined);
}));

test('failed settings refresh does not repaint stale AI settings', () => withApp(async page => {
  const value = await page.evaluate(async () => {
    appState.adminData = { anthropicSettings: { model: 'stale-model' } };
    document.getElementById('anthropic-current-model').textContent = 'visible-model';
    apiRequest = async () => ({ ok: false, error: { message: 'ไม่สามารถเชื่อมต่อได้' } });
    await loadSettings();
    return document.getElementById('anthropic-current-model').textContent;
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
    label.querySelector('input').value = '1.00';
    label.querySelector('input').dispatchEvent(new Event('input'));
    return { calls, summary: receiptImageState.detailState.receiptSummary };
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
    const coupon = document.getElementById('receipt-couponScope'); coupon.value = 'all_products'; coupon.dispatchEvent(new Event('change'));
    const tax = document.getElementById('receipt-receiptTaxScope');
    if (tax) { tax.value = 'products_only'; tax.dispatchEvent(new Event('change')); }
    const zero = document.getElementById('receipt-zero-basis-business');
    if (zero) { zero.value = 'workshop'; zero.dispatchEvent(new Event('change')); }
    const category = document.querySelector('[data-shipping-business-id="workshop"]');
    if (category) { category.value = 'ws_materials'; category.dispatchEvent(new Event('change')); }
    return { eligible: receiptImageState.detailState.items[0].orderDiscountEligible,
      taxScope: receiptImageState.detailState.receiptSummary.receiptTaxScope,
      categoryVisible: Boolean(category), valid: validateReceiptDetailState(receiptImageState.detailState).valid };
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
    const input = label.querySelector('input'); input.value = '10.00'; input.dispatchEvent(new Event('input'));
    return Boolean(document.getElementById('receipt-zero-basis-business'));
  });
  assert.equal(result, true);
}));

test('editing a legacy coupon target opts into the explicit order contract', () => withApp(async page => {
  const result = await page.evaluate(() => {
    showManualForm(null);
    receiptImageState = { detailState: receiptStateFromSavedDetail({ receipt: {
      paymentTotalSatang: 100, receiptDiscountSatang: 100, receiptTaxSatang: 0, receiptTaxMode: 'none', roundingSatang: 0
    }, items: [{ name: 'A', businessId: 'household', categoryId: 'hh_food', finalAmountSatang: 100 },
      { name: 'B', businessId: 'workshop', categoryId: 'ws_materials', finalAmountSatang: 100 }] }, 'household') };
    renderReceiptDetails();
    const control = document.querySelectorAll('.receipt-item-options input')[2];
    control.checked = false; control.dispatchEvent(new Event('change'));
    return attachReceiptDetails({}, receiptImageState.detailState);
  });
  assert.equal(result.receiptSummary.couponScope, 'selected_products');
  assert.equal(result.receiptSummary.orderDiscountSatang, 100);
  assert.deepEqual(result.items.map(item => item.orderDiscountEligible), [true, false]);
}));

test('new manual form clears a canceled receipt and its old errors', () => withApp(async page => {
  const state = await page.evaluate(() => {
    receiptImageState = { base64: 'old', previewUrl: 'old' };
    document.getElementById('form-errors').textContent = 'old error';
    showManualForm(null);
    return { image: receiptImageState, hidden: document.getElementById('form-errors').hidden };
  });
  assert.deepEqual(state, { image: null, hidden: true });
}));

test('a late receipt detail response cannot overwrite a newer form', () => withApp(async page => {
  const state = await page.evaluate(async () => {
    let resolveDetail;
    apiRequest = () => new Promise(resolve => { resolveDetail = resolve; });
    const old = showTransactionForm({ id: 'old', receiptUrl: 'https://example.com/image', businessId: 'household', type: 'expense', date: '2026-09-10', amount: 1 });
    showManualForm(null);
    resolveDetail({ ok: true, data: { receipt: { id: 'old', paymentTotalSatang: 100 }, items: [] } });
    await old;
    return { image: receiptImageState, editing: editingTransaction, amount: formValue('form-amount') };
  });
  assert.deepEqual(state, { image: null, editing: null, amount: '' });
}));

test('transport failure becomes a handled API error rather than a rejected promise', () => withApp(async page => {
  const result = await page.evaluate(async () => {
    let fail;
    const run = { withSuccessHandler() { return run; }, withFailureHandler(callback) { fail = callback; return run; }, getBootstrap() { fail(new Error('network')); } };
    window.google = { script: { run } };
    try { return await apiRequest('getBootstrap'); } catch (_) { return { rejected: true }; }
  });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'NETWORK_ERROR');
}));

test('authorization failure is distinguished without exposing the provider error', () => withApp(async page => {
  const result = await page.evaluate(async () => {
    let fail;
    const run = { withSuccessHandler() { return run; }, withFailureHandler(callback) { fail = callback; return run; }, getBootstrap() { fail(new Error('Authorization is required to perform that action for secret@example.com')); } };
    window.google = { script: { run } };
    return apiRequest('getBootstrap');
  });
  assert.equal(result.error.code, 'AUTHORIZATION_REQUIRED');
  assert.equal(result.error.message.includes('secret@example.com'), false);
}));

test('bootstrap failure hides unusable actions and provides one safe retry', () => withApp(async page => {
  const state = await page.evaluate(async () => {
    apiRequest = async () => ({ ok:false,error:{code:'DATA_ACCESS_DENIED',message:'บัญชีนี้ไม่มีสิทธิ์เข้าถึงข้อมูล กรุณาติดต่อเจ้าของ'} });
    await startApp();
    return {
      dashboardHidden:document.getElementById('dashboard').hidden,
      addHidden:document.getElementById('add-transaction').hidden,
      retryLabels:Array.from(document.querySelectorAll('#status button')).map(button => button.textContent),
      message:document.getElementById('status').childNodes[0].textContent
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
    resolveAnalysis({ ok: true, data: { type: 'expense', amount: 999, categoryId: 'hh_food' } });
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
    name.value = 'Manual correction'; name.dispatchEvent(new Event('input'));
    resolveAnalysis({ ok: true, data: { type: 'expense', date: null, amount: 100, vendor: '', categoryId: 'hh_food',
      receiptSummary: { paymentTotalSatang: 10000 },
      items: [{ name: 'AI old result', businessId: 'household', categoryId: 'hh_food', finalAmountSatang: 10000 }] } });
    await pending;
    return { name: receiptImageState.detailState.items[0].name, analysisName: receiptImageState.analysis.items && receiptImageState.analysis.items[0].name };
  });
  assert.deepEqual(result, { name: 'Manual correction', analysisName: undefined });
}));

test('shipping amount input applies and clears the unique category in the rendered flow', () => withApp(async page => {
  const result = await page.evaluate(() => {
    showManualForm(null);
    bootstrapData.categories.push({ id: 'hh_shipping', businessId: 'household', type: 'expense',
      nameTh: 'Shipping', nameEn: 'Shipping', active: true });
    receiptImageState = { detailState: createReceiptDetailState({ receiptSummary: {
      paymentTotalSatang: 10000, orderDiscountSatang: 0, shippingFeeSatang: 500,
      shippingDiscountSatang: 500, couponScope: 'none', paymentStatus: 'confirmed'
    }, items: [{ name: 'A', businessId: 'household', categoryId: 'hh_food', finalAmountSatang: 10000,
      shippingEligible: true }] }, 'household') };
    renderReceiptDetails();
    const discount = document.querySelector('[data-receipt-field="receiptSummary.shippingDiscountSatang"]');
    discount.value = '0.00'; discount.dispatchEvent(new Event('input'));
    const positive = { visible: Boolean(document.querySelector('[data-shipping-business-id="household"]')),
      category: receiptImageState.detailState.shippingAllocation.categoryByBusiness.household || '' };
    discount.value = '5.00'; discount.dispatchEvent(new Event('input'));
    return { positive, free: {
      visible: Boolean(document.querySelector('[data-shipping-business-id="household"]')),
      categories: Object.keys(receiptImageState.detailState.shippingAllocation.categoryByBusiness)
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
      document.getElementById('form-business').value = 'workshop';
      document.getElementById('form-type').value = 'expense';
      bootstrapData.categories = serverCategories;
      receiptImageState = { detailState: createReceiptDetailState({ receiptSummary: {
        paymentTotalSatang: 19200, orderDiscountSatang: 0, shippingFeeSatang: 5400,
        shippingDiscountSatang: 0, receiptTaxSatang: 0, receiptTaxMode: 'none', roundingSatang: 0,
        couponScope: 'none', paymentStatus: 'confirmed'
      }, items: [{ name: 'Feed', quantity: 2, unitPriceSatang: 6900, finalAmountSatang: 13800,
        businessId: 'workshop', categoryId: 'ws_materials', shippingEligible: true }] }, 'workshop') };
      renderReceiptDetails();
      const validation = validateReceiptDetailState(receiptImageState.detailState,
        { categories: bootstrapData.categories, type: 'expense' });
      const shipping = document.querySelector('[data-shipping-business-id="workshop"]');
      return {
        category: shipping && shipping.value,
        advancedOpen: document.getElementById('receipt-advanced').open,
        valid: validation.valid,
        total: calculateReceiptDetailState(receiptImageState.detailState).calculatedTotalSatang,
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
      const calls = [];
      apiRequest = async (name, args) => {
        calls.push({ name, args });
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
      dashboardRequestController.request = async () => {};
      await startApp();
      showManualForm(null);
      document.getElementById('form-business').value = 'workshop';
      refreshFormCategories();
      preprocessReceiptImage = async () => ({ base64: 'fixture', mimeType: 'image/jpeg', previewUrl: '' });
      initializeReceiptUi();
      const transfer = new DataTransfer();
      transfer.items.add(new File(['fixture'], 'receipt.jpg', { type: 'image/jpeg' }));
      const input = document.getElementById('receipt-file');
      input.files = transfer.files;
      input.dispatchEvent(new Event('change'));
      await new Promise(resolve => setTimeout(resolve, 0));
      await analyzeSelectedReceipt();
      const beforeSave = {
        advancedOpen: document.getElementById('receipt-advanced').open,
        shippingCategory: receiptImageState.detailState.shippingAllocation.categoryByBusiness.workshop || '',
        total: calculateReceiptDetailState(receiptImageState.detailState).calculatedTotalSatang
      };
      await submitManualForm({ preventDefault() {} });
      const save = calls.find(call => call.name === 'createTransaction');
      return { beforeSave, payload: save && save.args[0],
        advancedOpenAfterSave: document.getElementById('receipt-advanced').open,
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
    shipping: result.payload && result.payload.shippingAllocation.categoryByBusiness.workshop,
    orderDiscount: result.payload && result.payload.receiptSummary.orderDiscountSatang,
    shippingFee: result.payload && result.payload.receiptSummary.shippingFeeSatang,
    quantity: result.payload && result.payload.items[0].quantity,
    unitPrice: result.payload && result.payload.items[0].unitPriceSatang,
    productTotal: result.payload && result.payload.items[0].finalAmountSatang,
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

test('ambiguous shipping categories open details with a reason instead of silently choosing', () => withApp(async page => {
  const result = await page.evaluate(() => {
    showManualForm(null);
    document.getElementById('form-business').value = 'workshop';
    document.getElementById('form-type').value = 'expense';
    bootstrapData.categories = bootstrapData.categories.concat([
      { id: 'ship_a', businessId: 'workshop', type: 'expense', nameEn: 'Shipping' },
      { id: 'ship_b', businessId: 'workshop', type: 'expense', nameEn: 'Delivery' }
    ]);
    receiptImageState = { detailState: createReceiptDetailState({ receiptSummary: {
      paymentTotalSatang: 19200, orderDiscountSatang: 0, shippingFeeSatang: 5400,
      shippingDiscountSatang: 0, receiptTaxSatang: 0, receiptTaxMode: 'none', roundingSatang: 0,
      couponScope: 'none', paymentStatus: 'confirmed'
    }, items: [{ name: 'Feed', finalAmountSatang: 13800, businessId: 'workshop',
      categoryId: 'ws_materials', shippingEligible: true }] }, 'workshop') };
    renderReceiptDetails();
    const validation = validateReceiptDetailState(receiptImageState.detailState,
      { categories: bootstrapData.categories, type: 'expense' });
    renderReceiptFieldErrors(validation.errors);
    return { open: document.getElementById('receipt-advanced').open,
      message: document.querySelector('.receipt-field-error').textContent,
      selected: receiptImageState.detailState.shippingAllocation.categoryByBusiness.workshop || '' };
  });
  assert.deepEqual(result, { open: true,
    message: 'พบหมวดหมู่ค่าจัดส่งที่ใช้งานหลายรายการ กรุณาเลือกหมวดหมู่ที่ถูกต้อง', selected: '' });
}));

test('image conversion ignores out-of-order selections and completion after removal', () => withApp(async page => {
  const result = await page.evaluate(async () => {
    const pending = {};
    preprocessReceiptImage = file => new Promise(resolve => { pending[file.name] = resolve; });
    initializeReceiptUi();
    const input = document.getElementById('receipt-file');
    const select = name => { const transfer = new DataTransfer(); transfer.items.add(new File(['x'], name, { type: 'image/jpeg' })); input.files = transfer.files; input.dispatchEvent(new Event('change')); };
    receiptImageState = { base64: 'old' };
    select('A');
    const clearedOnStart = receiptImageState === null;
    select('B');
    pending.B({ base64: 'B', previewUrl: '' }); await Promise.resolve();
    pending.A({ base64: 'A', previewUrl: '' }); await Promise.resolve();
    const latest = receiptImageState.base64;
    select('C'); clearReceiptImage();
    pending.C({ base64: 'C', previewUrl: '' }); await Promise.resolve();
    return { clearedOnStart, latest, removed: receiptImageState === null };
  });
  assert.deepEqual(result, { clearedOnStart: true, latest: 'B', removed: true });
}));

test('failed category update is visible and does not reload as success', () => withApp(async page => {
  const result = await page.evaluate(async () => {
    let reloads = 0;
    loadSettings = () => { reloads += 1; };
    apiRequest = async () => ({ ok: false, error: { message: 'ไม่มีสิทธิ์' } });
    renderCategorySettings({ businesses: bootstrapData.businesses.map(item => Object.assign({ active: true }, item)), categories: [{ id: 'hh_food', businessId: 'household', nameTh: 'อาหาร', nameEn: 'Food', keywords: 'market', type: 'expense', sortOrder: 1, active: true }] });
    document.querySelector('#category-settings-list button').click();
    document.getElementById('category-editor-name-th').value = 'changed';
    await submitCategory({ preventDefault() {} });
    return { reloads, message: document.getElementById('category-editor-status').textContent, value: document.getElementById('category-editor-name-th').value };
  });
  assert.equal(result.reloads, 0);
  assert.equal(result.message, 'ไม่มีสิทธิ์');
  assert.equal(result.value, 'changed');
}));

test('business selection in transaction screen loads the selected ledger, not dashboard', () => withApp(async page => {
  const requests = await page.evaluate(async () => {
    const requests = [];
    apiRequest = async (name, args) => { requests.push({ name, args }); return { ok: true, data: { items: [], total: 0, summary: { income: 0, expense: 0, net: 0 } } }; };
    appState.screen = 'transactions';
    renderTabs();
    document.querySelectorAll('#business-tabs button')[2].click();
    await Promise.resolve();
    return requests;
  });
  assert.equal(requests[0]?.name, 'listTransactions');
  assert.equal(requests[0].args[0].businessId, 'workshop');
}));

test('transaction category filter and next page expose records beyond the first fifty', () => withApp(async page => {
  await page.evaluate(() => {
    window.listQueries = [];
    apiRequest = async (name, args) => { listQueries.push(args[0]); return { ok: true, data: { items: [{ id: String(args[0].offset), date: '2026-09-10', amount: 1, type: 'expense' }], total: 51, summary: { income: 0, expense: 51, net: -51 } } }; };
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
    showManualForm({ id: 'saved', updatedAt: 'version', businessId: 'household', categoryId: 'hh_food', type: 'expense', date: '2026-09-10', amount: 320 });
    receiptImageState = { base64: 'new-image', mimeType: 'image/jpeg', previewUrl: 'data:,', analysis: { confidence: 0.9, model: 'gemini:test' }, detailState: createReceiptDetailState({
      receiptSummary: { paymentTotalSatang: 32000, paymentStatus: 'confirmed' },
      items: [{ name: 'Bread', businessId: 'household', categoryId: 'hh_food', finalAmountSatang: 32000 }]
    }, 'household') };
    let request;
    apiRequest = async (name, args) => { request = { name, args }; return { ok: false, error: { code: 'NETWORK_ERROR' } }; };
    await submitManualForm({ preventDefault() {} });
    return request;
  });
  assert.equal(result.name, 'updateTransaction');
  assert.deepEqual(result.args[1].image, { base64: 'new-image', mimeType: 'image/jpeg' });
  assert.equal(result.args[1].aiModel, 'gemini:test');
  assert.equal(result.args[1].items.length, 1);
  assert.equal(result.args[1].inputMethod, undefined);
}));

async function autoAnalyzeSetup(page, businessId) {
  await page.evaluate(id => {
    appState.businessId = id; showManualForm(null); initializeReceiptUi();
    preprocessReceiptImage = async file => ({ base64: file.name, mimeType: 'image/jpeg', previewUrl: 'data:image/jpeg;base64,' + file.name });
    window.calls = []; window.resolvers = {};
    apiRequest = (name, args) => { calls.push(args[0].base64); return new Promise(resolve => { resolvers[args[0].base64] = resolve; }); };
    window.select = name => selectReceiptImage({ files: [{ name }] });
    window.okResult = amount => ({ ok: true, data: { type: 'expense', date: '2026-10-01', amount, vendor: 'Shop', categoryId: 'hh_food' } });
    window.button = () => { const b = document.getElementById('receipt-analyze'); return { hidden: b.hidden, disabled: b.disabled, text: b.textContent }; };
  }, businessId);
}

test('selecting a receipt image starts analysis once and fills the form without saving', () => withApp(async page => {
  await autoAnalyzeSetup(page, 'household');
  const result = await page.evaluate(async () => {
    await select('a');
    const during = button();
    const hintHidden = document.getElementById('receipt-business-hint').hidden;
    await analyzeSelectedReceipt();
    resolvers.a(okResult(123)); await new Promise(r => setTimeout(r));
    await analyzeSelectedReceipt();
    return { calls, during, after: button(), amount: formValue('form-amount'), vendor: formValue('form-vendor'), screen: document.getElementById('app').dataset.screen, hintHidden };
  });
  assert.deepEqual(result, { calls: ['a'], during: { hidden: false, disabled: true, text: 'กำลังวิเคราะห์ใบเสร็จ...' },
    after: { hidden: true, disabled: false, text: 'วิเคราะห์ใบเสร็จ' }, amount: '123', vendor: 'Shop', screen: 'form', hintHidden: true });
}));

test('replacing the image during analysis keeps only the newer result and its busy button', () => withApp(async page => {
  await autoAnalyzeSetup(page, 'household');
  const result = await page.evaluate(async () => {
    await select('old'); await select('new');
    resolvers.old(okResult(111)); await new Promise(r => setTimeout(r));
    const whileNewPending = button();
    resolvers.new(okResult(222)); await new Promise(r => setTimeout(r));
    return { calls, whileNewPending, amount: formValue('form-amount') };
  });
  assert.deepEqual(result, { calls: ['old', 'new'], whileNewPending: { hidden: false, disabled: true, text: 'กำลังวิเคราะห์ใบเสร็จ...' }, amount: '222' });
}));

test('a failed analysis shows the error and the analyze button, which retries', () => withApp(async page => {
  await autoAnalyzeSetup(page, 'household');
  const result = await page.evaluate(async () => {
    await select('a');
    resolvers.a({ ok: false, error: { code: 'AI_FAILED', message: 'ไม่สามารถวิเคราะห์ใบเสร็จได้ กรุณากรอกข้อมูลเอง' } }); await new Promise(r => setTimeout(r));
    const failed = { button: button(), error: document.getElementById('form-errors').textContent };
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
    document.getElementById('form-date').value = '2026-01-01';
    resolvers.a(okResult(77)); await new Promise(r => setTimeout(r));
    return { button: button(), errorShown: !document.getElementById('form-errors').hidden, amount: formValue('form-amount') };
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
    return { business, calls, hint: hint.hidden ? null : hint.textContent, amount: formValue('form-amount') };
  });
  assert.deepEqual(result, { business: 'household', calls: ['a'], hint: null, amount: '10' });
}));

test('with no active account the form shows the settings hint and cannot save', () => withApp(async page => {
  const result = await page.evaluate(() => {
    bootstrapData.businesses = []; appState.businessId = 'ALL'; showManualForm(null);
    const business = document.getElementById('form-business');
    const options = Array.from(business.options).map(option => ({ value: option.value, text: option.textContent, disabled: option.disabled }));
    return { options, selectDisabled: business.disabled, saveDisabled: document.getElementById('form-save').disabled };
  });
  assert.deepEqual(result, { options: [{ value: '', text: 'กรุณาลงทะเบียนบัญชีในหน้าตั้งค่า', disabled: true }], selectDisabled: true, saveDisabled: true });
}));
