import assert from 'node:assert/strict';
import test from 'node:test';
import { openApp } from '../helpers/live-page.ts';
import type { Page } from 'playwright';

async function withApp(run: (page: Page) => Promise<unknown>) {
  const app = await openApp();
  try {
    await run(app.page);
    assert.deepEqual(app.consoleErrors, []);
  } finally { await app.browser.close(); }
}

// Sets up the form the way a finished analysis leaves it.
/** An analysis result as the form receives it; the tests set only what they need. */
type Analysis = { receiptSummary: ReceiptSummary & { paymentTotalSatang: number }; items: Partial<ReceiptLineItem>[] };
const openDetails = (page: Page, result: Analysis) => page.evaluate((analysis) => {
  crypto.randomUUID = () => '123e4567-e89b-42d3-a456-426614174000';
  showManualForm(null);
  (document.getElementById('form-business')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value = 'household';
  refreshFormCategories();
  bootstrapData!.categories.push({ id: 'hh_ship_a', businessId: 'household', type: 'expense', nameTh: 'ค่าขนส่ง', nameEn: 'Shipping' } as Bootstrap["categories"][number],
    { id: 'hh_ship_b', businessId: 'household', type: 'expense', nameTh: 'ค่าจัดส่ง', nameEn: 'Delivery' } as Bootstrap["categories"][number]);
  // Cast: same as the app, a number is set to .value (the element turns it into text).
  (document.getElementById('form-amount')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value = (analysis.receiptSummary.paymentTotalSatang / 100) as unknown as string;
  receiptImageState = { previewUrl: '', analysisStatus: 'done', detailState: createReceiptDetailState(analysis, 'household') };
  renderReceiptPreview(); renderReceiptDetails();
}, result);

const discounted = { receiptSummary: { paymentTotalSatang: 28100, orderDiscountSatang: 7800, shippingFeeSatang: 7700,
  shippingDiscountSatang: 3800, receiptTaxSatang: 0, receiptTaxMode: 'none', roundingSatang: 0, couponScope: 'unknown' },
items: [{ name: 'Shop', quantity: 1, finalAmountSatang: 32000, businessId: 'household', categoryId: 'removed', shippingEligible: true }] };

const readState = (page: Page) => page.evaluate(() => {
  const state = receiptImageState!.detailState;
  return { coupon: (document.getElementById('receipt-couponScope')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value,
    item: (document.querySelector('.receipt-item [data-receipt-field="categoryId"]')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value,
    shipping: (document.querySelector('[data-shipping-business-id="household"]')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value,
    valid: validateReceiptDetailState(state!, { categories: bootstrapData!.categories, type: 'expense' }).valid,
    categoryState: state!.items[0].categoryId };
});

test('a discounted receipt with unresolved fields needs no choices and passes validation', () => withApp(async (page) => {
  await openDetails(page, discounted);
  assert.deepEqual(await readState(page), { coupon: 'all_products', item: 'hh_other', shipping: 'hh_other', valid: true, categoryState: 'hh_other' });
}));

test('user choices survive re-rendering, including an explicit unknown coupon scope', () => withApp(async (page) => {
  await openDetails(page, discounted);
  const pick = (selector: string, value: string) => page.evaluate(([s, v]: [string, string]) => { const n = document.querySelector(s); (n! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value = v; n!.dispatchEvent(new Event('change')); }, [selector, value] as [string, string]);
  await pick('.receipt-item [data-receipt-field="categoryId"]', 'hh_food');
  await pick('[data-shipping-business-id="household"]', 'hh_ship_b');
  await pick('#receipt-couponScope', 'unknown');
  await page.evaluate(() => { renderReceiptDetails(); renderReceiptDetails(); });
  const state = await readState(page);
  assert.equal(state.coupon, 'unknown');
  assert.equal(state.item, 'hh_food');
  assert.equal(state.shipping, 'hh_ship_b');
  assert.equal(state.valid, false);
}));

test('moving an item to another business applies the same category rule', () => withApp(async (page) => {
  await openDetails(page, discounted);
  const result = await page.evaluate(() => {
    const select = document.querySelector('.receipt-item .receipt-business-select');
    (select! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value = 'workshop'; select!.dispatchEvent(new Event('change'));
    const state = receiptImageState!.detailState;
    return { item: (document.querySelector('.receipt-item [data-receipt-field="categoryId"]')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value,
      shipping: (document.querySelector('[data-shipping-business-id="workshop"]')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value,
      stateShipping: state!.shippingAllocation.categoryByBusiness.workshop,
      expectedOther: bootstrapData!.categories.filter((c) => c.businessId === 'workshop' && c.type === 'expense' && /_other$/.test(c.id)).map((c) => c.id) };
  });
  assert.equal(result.expectedOther.length, 1);
  assert.equal(result.item, result.expectedOther[0]);
  assert.ok(result.shipping);
  assert.equal(result.shipping, result.stateShipping);
}));

test('switching the form type re-resolves item categories for the new type', () => withApp(async (page) => {
  await openDetails(page, discounted);
  const result = await page.evaluate(() => {
    initializeReceiptUi();
    const type = document.getElementById('form-type');
    (type! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value = 'income'; type!.dispatchEvent(new Event('change'));
    const shown = document.querySelector('.receipt-item [data-receipt-field="categoryId"]');
    return { shown: (shown! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value, state: receiptImageState!.detailState!.items[0].categoryId };
  });
  assert.equal(result.shown, 'hh_income_other');
  assert.equal(result.state, 'hh_income_other');
}));

test('typing a discount onto an automatic none scope moves it to all products', () => withApp(async (page) => {
  await openDetails(page, { receiptSummary: { paymentTotalSatang: 9000, orderDiscountSatang: 0, shippingFeeSatang: 0,
    shippingDiscountSatang: 0, receiptTaxSatang: 0, receiptTaxMode: 'none', roundingSatang: 0, couponScope: 'unknown' },
  items: [{ name: 'A', quantity: 1, finalAmountSatang: 10000, businessId: 'household', categoryId: 'hh_food' }] });
  const result = await page.evaluate(() => {
    const before = (document.getElementById('receipt-couponScope')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value;
    const input = document.querySelector('[data-receipt-field="receiptSummary.orderDiscountSatang"]');
    (input! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value = '10.00'; input!.dispatchEvent(new Event('input'));
    return { before, after: (document.getElementById('receipt-couponScope')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value,
      eligible: receiptImageState!.detailState!.items[0].orderDiscountEligible };
  });
  assert.deepEqual(result, { before: 'none', after: 'all_products', eligible: true });
}));

test('the coupon dropdown keeps its options and the screen fits at 375, 768 and 1280px', () => withApp(async (page) => {
  await openDetails(page, discounted);
  for (const width of [375, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const result = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth > window.innerWidth,
      options: Array.from((document.getElementById('receipt-couponScope')! as HTMLSelectElement).options).map(o => o.value)
    }));
    assert.deepEqual(result, { overflow: false, options: ['all_products', 'selected_products', 'none', 'unknown'] });
    if (process.env.RECEIPT_SHOT_DIR) await page.screenshot({ path: process.env.RECEIPT_SHOT_DIR + '/receipt-' + width + '.png', fullPage: true });
  }
}));

test('a discount typed after choosing none, or on a legacy receipt, leaves a savable scope', () => withApp(async (page) => {
  await openDetails(page, { receiptSummary: { paymentTotalSatang: 9000, orderDiscountSatang: 0, shippingFeeSatang: 0,
    shippingDiscountSatang: 0, receiptTaxSatang: 0, receiptTaxMode: 'none', roundingSatang: 0, couponScope: 'selected_products' },
  items: [{ name: 'A', quantity: 1, finalAmountSatang: 10000, businessId: 'household', categoryId: 'hh_food' }] });
  const result = await page.evaluate(() => {
    const scope = document.getElementById('receipt-couponScope');
    (scope! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value = 'none'; scope!.dispatchEvent(new Event('change'));
    const redrawn = (document.getElementById('receipt-couponScope')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value;
    const type = (value: string) => { const input = document.querySelector('[data-receipt-field="receiptSummary.orderDiscountSatang"]'); (input! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value = value; input!.dispatchEvent(new Event('input')); };
    type('10.00');
    const manual = (document.getElementById('receipt-couponScope')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value;
    receiptImageState!.detailState!.legacyContract = true;
    (document.getElementById('receipt-couponScope')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value = 'none';
    receiptImageState!.detailState!.receiptSummary.couponScope = 'none';
    type('20.00');
    return { redrawn, manual, legacy: receiptImageState!.detailState!.receiptSummary.couponScope };
  });
  assert.deepEqual(result, { redrawn: 'none', manual: 'all_products', legacy: 'all_products' });
}));

test('changing the business of a one-business receipt moves its lines to that business', () => withApp(async (page) => {
  const items = await page.evaluate(() => {
    crypto.randomUUID = () => '123e4567-e89b-42d3-a456-426614174000';
    showManualForm(null);
    const business = document.getElementById('form-business')! as HTMLSelectElement;
    business.value = 'workshop'; refreshFormCategories();
    receiptImageState = { previewUrl: '', analysisStatus: 'done', existingReceiptId: 'r1', detailState: createReceiptDetailState({ receiptSummary: { paymentTotalSatang: 20000, orderDiscountSatang: 0,
      shippingFeeSatang: 0, shippingDiscountSatang: 0, receiptTaxSatang: 0, receiptTaxMode: 'none', roundingSatang: 0, couponScope: 'none' } as ReceiptSummary,
    items: [{ name: 'Wood', quantity: 1, finalAmountSatang: 20000, businessId: 'workshop', categoryId: 'ws_materials', shippingEligible: true }] }, 'workshop') };
    renderReceiptPreview(); renderReceiptDetails();
    business.value = 'household'; business.dispatchEvent(new Event('change'));
    const payload = attachReceiptDetails({ expectedUpdatedAt: 'v1' } as TransactionPatch, receiptImageState!.detailState);
    return payload.items!.map((item) => [item.businessId, item.categoryId]);
  });
  assert.deepEqual(items, [['household', 'hh_other']]);
}));

test('changing the business leaves a receipt split across businesses as it is', () => withApp(async (page) => {
  const items = await page.evaluate(() => {
    crypto.randomUUID = () => '123e4567-e89b-42d3-a456-426614174000';
    showManualForm(null);
    const business = document.getElementById('form-business')! as HTMLSelectElement;
    business.value = 'workshop'; refreshFormCategories();
    receiptImageState = { previewUrl: '', analysisStatus: 'done', existingReceiptId: 'r1', detailState: createReceiptDetailState({ receiptSummary: { paymentTotalSatang: 30000, orderDiscountSatang: 0,
      shippingFeeSatang: 0, shippingDiscountSatang: 0, receiptTaxSatang: 0, receiptTaxMode: 'none', roundingSatang: 0, couponScope: 'none' } as ReceiptSummary,
    items: [{ name: 'Wood', quantity: 1, finalAmountSatang: 20000, businessId: 'workshop', categoryId: 'ws_materials', shippingEligible: true },
      { name: 'Food', quantity: 1, finalAmountSatang: 10000, businessId: 'household', categoryId: 'hh_food', shippingEligible: true }] }, 'workshop') };
    renderReceiptPreview(); renderReceiptDetails();
    business.value = 'household'; business.dispatchEvent(new Event('change'));
    return receiptImageState!.detailState!.items.map((item) => [item.businessId, item.categoryId]);
  });
  assert.deepEqual(items, [['workshop', 'ws_materials'], ['household', 'hh_food']]);
}));

test('changing the business of a new analyzed receipt leaves its lines for re-analysis', () => withApp(async (page) => {
  const items = await page.evaluate(() => {
    crypto.randomUUID = () => '123e4567-e89b-42d3-a456-426614174000';
    showManualForm(null);
    const business = document.getElementById('form-business')! as HTMLSelectElement;
    business.value = 'workshop'; refreshFormCategories();
    receiptImageState = { previewUrl: '', analysisStatus: 'done', detailState: createReceiptDetailState({ receiptSummary: { paymentTotalSatang: 20000, orderDiscountSatang: 0,
      shippingFeeSatang: 0, shippingDiscountSatang: 0, receiptTaxSatang: 0, receiptTaxMode: 'none', roundingSatang: 0, couponScope: 'none' } as ReceiptSummary,
    items: [{ name: 'Wood', quantity: 1, finalAmountSatang: 20000, businessId: 'workshop', categoryId: 'ws_materials', shippingEligible: true }] }, 'workshop') };
    receiptImageState.detailEditVersion = receiptEditVersion;
    renderReceiptPreview(); renderReceiptDetails();
    moveReceiptToSelectedBusiness_();
    return [receiptImageState.detailEditVersion === receiptEditVersion, receiptImageState.detailState!.items[0].businessId];
  });
  assert.deepEqual(items, [true, 'workshop']);
}));
