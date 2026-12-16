import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { loadClientI18n } from './helpers/client-i18n.ts';

function subject() {
  const source = fs.readFileSync(path.resolve(import.meta.dirname, '../dist/ui/receipt.html'), 'utf8')
    .replace(/^<script>\s*/, '').replace(/\s*<\/script>\s*$/, '');
  const context = vm.createContext({ console, Set, Array, Number, Object, String, Math, JSON });loadClientI18n(context);
  vm.runInContext(source, context);
  return context;
}

test('receipt confirmation calculates order discount and net shipping separately', () => {
  const c = subject();
  const state = c.createReceiptDetailState({ receiptSummary: {
    paymentTotalSatang: 28100, orderDiscountSatang: 7800, shippingFeeSatang: 7700,
    shippingDiscountSatang: 3800, receiptTaxSatang: 0, receiptTaxMode: 'none', roundingSatang: 0,
    couponScope: 'all_products', paymentStatus: 'confirmed'
  }, items: [{ name: 'Shop', finalAmountSatang: 32000, businessId: 'shop',
    categoryId: 'stock', orderDiscountEligible: true, shippingEligible: true }] }, 'shop');
  const result = c.calculateReceiptDetailState(state);
  assert.equal(result.netShippingSatang, 3900);
  assert.equal(result.calculatedTotalSatang, 28100);
  assert.equal(result.reconciliationStatus, 'matched');
});

test('saved detail restores shipping choices and does not restore synthetic shipping as a product', () => {
  const c = subject();
  const state = c.receiptStateFromSavedDetail({ receipt: {
    paymentTotalSatang: 28100, receiptDiscountSatang: 7800, shippingFeeSatang: 7700,
    shippingDiscountSatang: 3800, couponScope: 'all_products', paymentStatus: 'confirmed',
    receiptTaxSatang: 0, receiptTaxMode: 'none', receiptTaxScope: 'products_only', roundingSatang: 0,
    shippingAllocationJson: JSON.stringify({ version: 1,
      categoryByBusiness: { shop: 'shop-shipping' }, zeroBasisBusinessId: '' })
  }, items: [
    { lineKind: 'product', name: 'Shop', finalAmountSatang: 32000, businessId: 'shop', categoryId: 'stock' },
    { lineKind: 'shipping', name: 'Shipping', finalAmountSatang: 3900, businessId: 'shop', categoryId: 'shop-shipping' }
  ] }, 'shop');
  assert.equal(state.items.length, 1);
  assert.equal(state.shippingAllocation.categoryByBusiness.shop, 'shop-shipping');
  assert.equal(c.calculateReceiptDetailState(state).calculatedTotalSatang, 28100);
});

test('missing unit price is not inferred from a line total', () => {
  const c = subject();
  const item = c.normalizeReceiptItem_({ quantity: 2, unitPriceSatang: null,
    baseAmountSatang: null, finalAmountSatang: 6600 }, 'shop');
  assert.equal(item.unitPriceSatang, null);
  assert.equal(item.baseAmountSatang, null);
  assert.equal(item.finalAmountSatang, 6600);
});

test('analysis defaults enforce the selected business without accepting another business category', () => {
  const c = subject();
  const state = c.createReceiptDetailState({ receiptSummary: {
    paymentTotalSatang: 10000, orderDiscountSatang: 0, shippingFeeSatang: 0,
    shippingDiscountSatang: 0, receiptTaxSatang: 0, receiptTaxMode: 'none', roundingSatang: 0,
    couponScope: 'none', paymentStatus: 'confirmed'
  }, items: [{ name: 'Stock', quantity: 1, finalAmountSatang: 10000,
    businessId: 'workshop', categoryId: 'ws_materials', shippingEligible: true }] }, 'shop');
  c.applyReceiptConfirmationDefaults_(state, { selectedBusinessId: 'shop',
    selectedCategoryId: 'shop_stock', type: 'expense', enforceSelectedBusiness: true,
    categories: [
      { id: 'shop_stock', businessId: 'shop', type: 'expense', active: true },
      { id: 'ws_materials', businessId: 'workshop', type: 'expense', active: true }
    ] });
  assert.equal(state.items[0].businessId, 'shop');
  assert.equal(state.items[0].categoryId, 'shop_stock');
});

test('free shipping requires no category and clears stale shipping allocation', () => {
  const c = subject();
  const state = c.createReceiptDetailState({ receiptSummary: {
    paymentTotalSatang: 21200, orderDiscountSatang: 5400, shippingFeeSatang: 3800,
    shippingDiscountSatang: 3800, receiptTaxSatang: 0, receiptTaxMode: 'none', receiptTaxScope: 'unknown',
    roundingSatang: 0, couponScope: 'all_products', paymentStatus: 'confirmed'
  }, shippingAllocation: { version: 1, categoryByBusiness: { shop: 'shop_shipping' }, zeroBasisBusinessId: '' },
  items: [
    { name: 'Pink item', quantity: 2, unitPriceSatang: 6700, baseAmountSatang: 13400,
      finalAmountSatang: 13400, businessId: 'shop', categoryId: 'shop_stock', shippingEligible: true },
    { name: 'Blue item', quantity: 2, unitPriceSatang: 6600, baseAmountSatang: 13200,
      finalAmountSatang: 13200, businessId: 'shop', categoryId: 'shop_stock', shippingEligible: true }
  ] }, 'shop');
  const options = { selectedBusinessId: 'shop', selectedCategoryId: 'shop_stock', type: 'expense',
    categories: [
      { id: 'shop_stock', businessId: 'shop', type: 'expense', active: true },
      { id: 'shop_shipping', businessId: 'shop', type: 'expense', active: true, nameEn: 'Shipping' }
    ] };

  c.applyReceiptConfirmationDefaults_(state, options);

  assert.deepEqual(Array.from(c.receiptShippingBusinesses_(state)), []);
  assert.deepEqual(JSON.parse(JSON.stringify(state.shippingAllocation.categoryByBusiness)), {});
  assert.equal(c.validateReceiptDetailState(state).valid, true);
  assert.equal(c.calculateReceiptDetailState(state).calculatedTotalSatang, 21200);

  state.receiptSummary.shippingDiscountSatang = 0;
  c.applyReceiptConfirmationDefaults_(state, options);
  assert.equal(state.shippingAllocation.categoryByBusiness.shop, 'shop_shipping');

  state.receiptSummary.shippingDiscountSatang = 3800;
  c.applyReceiptConfirmationDefaults_(state, options);
  assert.deepEqual(JSON.parse(JSON.stringify(state.shippingAllocation.categoryByBusiness)), {});
});

test('shipping validation explains missing and ambiguous category candidates', () => {
  const c = subject();
  const state = c.createReceiptDetailState({ receiptSummary: {
    paymentTotalSatang: 19200, orderDiscountSatang: 0, shippingFeeSatang: 5400,
    shippingDiscountSatang: 0, receiptTaxSatang: 0, receiptTaxMode: 'none', roundingSatang: 0,
    couponScope: 'none', paymentStatus: 'confirmed'
  }, items: [{ name: 'Feed', quantity: 2, unitPriceSatang: 6900, finalAmountSatang: 13800,
    businessId: 'workshop', categoryId: 'ws_materials', shippingEligible: true }] }, 'workshop');
  const base: Partial<CategoryRow>[] = [{ id: 'ws_materials', businessId: 'workshop', type: 'expense', active: true, nameTh: 'ค่าวัตถุดิบ' }];

  const missing = c.validateReceiptDetailState(state, { categories: base, type: 'expense' });
  assert.equal(missing.errors['shippingAllocation.categoryByBusiness.workshop'],
    'ไม่พบหมวดหมู่ค่าจัดส่งที่ใช้งานสำหรับบัญชีนี้ กรุณาเพิ่มหรือเลือกหมวดหมู่');

  const ambiguous = c.validateReceiptDetailState(state, { categories: base.concat([
    { id: 'ship_a', businessId: 'workshop', type: 'expense', active: true, nameEn: 'Shipping' },
    { id: 'ship_b', businessId: 'workshop', type: 'expense', active: true, nameEn: 'Delivery' },
    { id: 'ship_archived', businessId: 'workshop', type: 'expense', active: false, nameEn: 'Shipping old' },
    { id: 'ship_income', businessId: 'workshop', type: 'income', active: true, nameEn: 'Shipping income' },
    { id: 'ship_other_business', businessId: 'household', type: 'expense', active: true, nameEn: 'Shipping' }
  ]), type: 'expense' });
  assert.equal(ambiguous.errors['shippingAllocation.categoryByBusiness.workshop'],
    'พบหมวดหมู่ค่าจัดส่งที่ใช้งานหลายรายการ กรุณาเลือกหมวดหมู่ที่ถูกต้อง');
});

test('a valid manual shipping category survives default refresh even with multiple automatic candidates', () => {
  const c = subject();
  const state = c.createReceiptDetailState({ receiptSummary: {
    paymentTotalSatang: 9700, orderDiscountSatang: 2000, shippingFeeSatang: 3800,
    shippingDiscountSatang: 0, receiptTaxSatang: 0, receiptTaxMode: 'none', roundingSatang: 0,
    couponScope: 'all_products', paymentStatus: 'confirmed'
  }, shippingAllocation: { version: 1, categoryByBusiness: { workshop: 'ws_other' }, zeroBasisBusinessId: '' },
  items: [{ name: 'Plant', quantity: 1, unitPriceSatang: 7900, finalAmountSatang: 7900,
    businessId: 'workshop', categoryId: 'ws_materials', orderDiscountEligible: true,
    shippingEligible: true }] }, 'workshop');
  const categories = [
    { id: 'ws_materials', businessId: 'workshop', type: 'expense', active: true },
    { id: 'ws_other', businessId: 'workshop', type: 'expense', active: true },
    { id: 'ship_a', businessId: 'workshop', type: 'expense', active: true, nameTh: 'ค่าขนส่ง' },
    { id: 'ship_b', businessId: 'workshop', type: 'expense', active: true, nameTh: 'ค่าจัดส่ง' }
  ];

  c.applyReceiptConfirmationDefaults_(state, { selectedBusinessId: 'workshop',
    selectedCategoryId: 'ws_materials', type: 'expense', categories });

  assert.equal(state.shippingAllocation.categoryByBusiness.workshop, 'ws_other');
  assert.equal(c.validateReceiptDetailState(state, { categories, type: 'expense' }).valid, true);
});

test('header category change fills item categories only where valid', () => {
  const c = subject();
  const listeners: Record<string, () => void> = {};
  const values: Record<string, string> = { 'form-category': 'stock', 'form-type': 'expense' };
  c.document = {
    getElementById: (id: string) => ({ addEventListener: (name: string, fn: () => void) => { listeners[id + ':' + name] = fn; } }),
    querySelector: () => null
  };
  c.formValue = (id: string) => values[id];
  c.renderReceiptDetails = () => {};
  c.bootstrapData = { categories: [
    { id: 'stock', businessId: 'shop', type: 'expense' },
    { id: 'packing', businessId: 'shop', type: 'expense' }
  ] };
  c.initializeReceiptUi();
  const change = listeners['form-category:change'];

  c.receiptImageState = { detailState: { items: [{ businessId: 'shop', categoryId: 'packing' }] } };
  change();
  assert.equal(c.receiptImageState.detailState.items[0].categoryId, 'stock');

  const items = [
    { businessId: 'shop', categoryId: 'packing' },
    { businessId: 'shop', categoryId: '' },
    { businessId: 'workshop', categoryId: '' }
  ];
  c.receiptImageState = { detailState: { items } };
  change();
  assert.deepEqual(items.map((item) => item.categoryId), ['packing', 'stock', '']);

  values['form-type'] = 'income';
  c.receiptImageState = { detailState: { items: [{ businessId: 'shop', categoryId: '' }] } };
  change();
  assert.equal(c.receiptImageState.detailState.items[0].categoryId, '');
});
