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

function summaryWith(fields: ReceiptSummary) {
  return Object.assign({ paymentTotalSatang: 10000, shippingFeeSatang: 0, shippingDiscountSatang: 0,
    receiptTaxSatang: 0, receiptTaxMode: 'none', roundingSatang: 0, paymentStatus: 'confirmed' }, fields);
}

const couponCases = [
  ['discount with unknown', { orderDiscountSatang: 500, couponScope: 'unknown' }, 'all_products'],
  ['discount without a scope', { orderDiscountSatang: 500 }, 'all_products'],
  ['negative discount with unknown', { orderDiscountSatang: -500, couponScope: 'unknown' }, 'all_products'],
  ['legacy discount field with unknown', { receiptDiscountSatang: 500, couponScope: 'unknown' }, 'all_products'],
  ['zero discount with unknown', { orderDiscountSatang: 0, couponScope: 'unknown' }, 'none'],
  ['no discount and no scope', {}, 'none'],
  ['selected products with discount', { orderDiscountSatang: 500, couponScope: 'selected_products' }, 'selected_products'],
  ['selected products without discount', { orderDiscountSatang: 0, couponScope: 'selected_products' }, 'selected_products'],
  ['none contradicted by a discount', { orderDiscountSatang: 500, couponScope: 'none' }, 'all_products'],
  ['none without a discount', { orderDiscountSatang: 0, couponScope: 'none' }, 'none']
] as [string, ReceiptSummary, string][];
for (const [name, fields, expected] of couponCases) {
  test('coupon scope default: ' + name, () => {
    const state = subject().createReceiptDetailState({ receiptSummary: summaryWith(fields),
      items: [{ name: 'A', finalAmountSatang: 10000, orderDiscountEligible: false },
        { name: 'B', finalAmountSatang: 500, orderDiscountEligible: true }] }, 'household');
    assert.equal(state.receiptSummary.couponScope, expected);
    if (expected === 'all_products') assert.deepEqual(Array.from(state.items, (item: ReceiptLineItem) => item.orderDiscountEligible), [true, true]);
    if (expected === 'selected_products') assert.deepEqual(Array.from(state.items, (item: ReceiptLineItem) => item.orderDiscountEligible), [false, true]);
  });
}

test('a manually chosen coupon scope survives the default refresh and the calculation copy', () => {
  const c = subject();
  const state = c.createReceiptDetailState({ receiptSummary: summaryWith({ orderDiscountSatang: 500, couponScope: 'unknown' }),
    items: [{ name: 'A', finalAmountSatang: 10000, businessId: 'household', categoryId: 'hh_food' }] }, 'household');
  const options = { selectedBusinessId: 'household', type: 'expense',
    categories: [{ id: 'hh_food', businessId: 'household', type: 'expense', active: true }] };
  for (const chosen of ['unknown', 'none', 'selected_products']) {
    state.receiptSummary.couponScope = chosen;
    c.applyReceiptConfirmationDefaults_(state, options);
    c.calculateReceiptDetailState(state);
    assert.equal(state.receiptSummary.couponScope, chosen);
  }
  state.receiptSummary.couponScope = 'unknown';
  assert.equal(c.validateReceiptDetailState(state).errors['receiptSummary.couponScope'], 'กรุณายืนยันขอบเขตคูปอง');
});

const hh = (id: string, fields?: Partial<CategoryRow>) => Object.assign({ id, businessId: 'household', type: 'expense', active: true, nameTh: id }, fields);
const itemCategoryCases = [
  ['valid category is kept', 'hh_b', 'hh_form', [hh('hh_b'), hh('hh_form'), hh('hh_other')], 'hh_b'],
  ['unknown id uses the form category', 'gone', 'hh_form', [hh('hh_form'), hh('hh_other')], 'hh_form'],
  ['other business id uses the form category', 'ws_x', 'hh_form', [hh('hh_form'), hh('ws_x', { businessId: 'workshop' })], 'hh_form'],
  ['wrong type id uses the form category', 'hh_inc', 'hh_form', [hh('hh_form'), hh('hh_inc', { type: 'income' })], 'hh_form'],
  ['archived id uses the form category', 'hh_old', 'hh_form', [hh('hh_form'), hh('hh_old', { active: false })], 'hh_form'],
  ['invalid form category uses _other', 'gone', 'ws_x', [hh('hh_a'), hh('hh_other'), hh('ws_x', { businessId: 'workshop' })], 'hh_other'],
  ['income-style suffix also counts as _other', '', '', [hh('hh_a'), hh('hh_income_other')], 'hh_income_other'],
  ['archived _other is skipped', '', '', [hh('hh_other', { active: false }), hh('hh_a')], 'hh_a'],
  ['no _other uses the first active', '', '', [hh('hh_old', { active: false }), hh('hh_a'), hh('hh_b')], 'hh_a'],
  ['no candidate stays empty for validation', 'gone', '', [hh('ws_x', { businessId: 'workshop' })], '']
];
for (const [name, categoryId, selectedCategoryId, categories, expected] of itemCategoryCases) {
  test('item category default: ' + name, () => {
    const c = subject();
    const state = c.createReceiptDetailState({ receiptSummary: summaryWith({}),
      items: [{ name: 'A', finalAmountSatang: 10000, businessId: 'household', categoryId }] }, 'household');
    c.applyReceiptConfirmationDefaults_(state, { selectedBusinessId: 'household', selectedCategoryId, type: 'expense', categories });
    assert.equal(state.items[0].categoryId, expected);
  });
}

const shippingCategoryCases = [
  ['unique shipping match wins over _other', [hh('hh_a'), hh('hh_other'), hh('ship', { nameEn: 'Shipping' })], undefined, 'ship'],
  ['no match uses _other', [hh('hh_a'), hh('hh_other')], undefined, 'hh_other'],
  ['several matches use _other', [hh('hh_a'), hh('hh_other'), hh('s1', { nameEn: 'Shipping' }), hh('s2', { nameEn: 'Delivery' })], undefined, 'hh_other'],
  ['several matches without _other use the first active', [hh('s1', { nameEn: 'Shipping' }), hh('s2', { nameEn: 'Delivery' })], undefined, 's1'],
  ['no match and no _other use the first active', [hh('hh_old', { active: false }), hh('hh_a')], undefined, 'hh_a'],
  ['invalid saved id is replaced', [hh('hh_a'), hh('hh_other')], 'gone', 'hh_other'],
  ['user choice is kept', [hh('hh_a'), hh('hh_other'), hh('ship', { nameEn: 'Shipping' })], 'hh_a', 'hh_a']
] as [string, Partial<CategoryRow>[], string | undefined, string][];
for (const [name, categories, current, expected] of shippingCategoryCases) {
  test('shipping category default: ' + name, () => {
    const c = subject();
    const state = c.createReceiptDetailState({ receiptSummary: summaryWith({ shippingFeeSatang: 500 }),
      shippingAllocation: { version: 1, categoryByBusiness: current ? { household: current } : {}, zeroBasisBusinessId: '' },
      items: [{ name: 'A', finalAmountSatang: 9500, businessId: 'household', categoryId: 'hh_a' }] }, 'household');
    const options = { selectedBusinessId: 'household', type: 'expense', categories };
    c.applyReceiptConfirmationDefaults_(state, options);
    c.applyReceiptConfirmationDefaults_(state, options);
    assert.equal(state.shippingAllocation.categoryByBusiness.household, expected);
    assert.equal(c.validateReceiptDetailState(state, options).errors['shippingAllocation.categoryByBusiness.household'], undefined);
  });
}

function zeroBasisState(c: vm.Context, businessIds: string[], zeroBasisBusinessId: string) {
  return c.createReceiptDetailState({ receiptSummary: summaryWith({ paymentTotalSatang: 500, shippingFeeSatang: 500,
    orderDiscountSatang: businessIds.length * 1000, couponScope: 'all_products' }),
  shippingAllocation: { version: 1, categoryByBusiness: {}, zeroBasisBusinessId },
  items: businessIds.map((businessId) => ({ name: businessId, finalAmountSatang: 1000, businessId, categoryId: businessId + '_other' })) }, 'household');
}
const zeroBasisCategories = ['household', 'workshop', 'studio'].map((businessId) => hh(businessId + '_other', { businessId }));
const zeroBasisCases = [
  ['one item business beats the form business', ['workshop'], '', 'household', 'workshop'],
  ['several item businesses use the form business', ['workshop', 'studio'], '', 'household', 'household'],
  ['no form business falls back to the first item business', ['workshop', 'studio'], '', '', 'workshop'],
  ['an unknown id is replaced', ['workshop'], 'removed', 'household', 'workshop'],
  ['a user choice is kept', ['workshop'], 'studio', 'household', 'studio']
] as [string, string[], string, string, string][];
for (const [name, businesses, current, selectedBusinessId, expected] of zeroBasisCases) {
  test('zero-basis business default: ' + name, () => {
    const c = subject();
    const state = zeroBasisState(c, businesses, current);
    const options = { selectedBusinessId, type: 'expense', categories: zeroBasisCategories };
    c.applyReceiptConfirmationDefaults_(state, options);
    assert.equal(state.shippingAllocation.zeroBasisBusinessId, expected);
    assert.equal(state.shippingAllocation.categoryByBusiness[expected], expected + '_other');
    assert.equal(c.validateReceiptDetailState(state, options).valid, true);
  });
}

test('an automatic zero-basis business follows item moves but a user choice does not', () => {
  const c = subject();
  const options = { selectedBusinessId: 'household', type: 'expense', categories: zeroBasisCategories };
  const state = zeroBasisState(c, ['household'], '');
  c.applyReceiptConfirmationDefaults_(state, options);
  assert.equal(state.shippingAllocation.zeroBasisBusinessId, 'household');
  state.items[0].businessId = 'workshop';
  c.applyReceiptConfirmationDefaults_(state, options);
  assert.equal(state.shippingAllocation.zeroBasisBusinessId, 'workshop');
  assert.deepEqual(Object.keys(state.shippingAllocation.categoryByBusiness), ['workshop']);

  const saved = zeroBasisState(c, ['household'], 'studio');
  saved.items[0].businessId = 'workshop';
  c.applyReceiptConfirmationDefaults_(saved, options);
  assert.equal(saved.shippingAllocation.zeroBasisBusinessId, 'studio');
});
