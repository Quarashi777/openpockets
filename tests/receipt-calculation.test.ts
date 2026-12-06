import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import type { AppServer, Loosened } from './helpers/apps-script-env.ts';

function subject() {
  const context = vm.createContext({ console });
  const file = path.resolve(import.meta.dirname, '..', 'dist', 'ReceiptCalculation.js');
  vm.runInContext(fs.readFileSync(file, 'utf8'), context, { filename: file });
  // The tests pass partial lines and raw AI values (null, 'unknown') on purpose.
  return context as Loosened<AppServer>;
}

test('parseSatang converts THB decimals without floating point arithmetic', () => {
  const c = subject();
  assert.equal(c.parseSatang_('3,189.05'), 318905);
  assert.equal(c.parseSatang_(-12.3), -1230);
  assert.equal(c.parseSatang_('0.01'), 1);
  assert.equal(c.parseSatang_(null), null);
  assert.throws(() => c.parseSatang_('1.234'));
});

test('receipt calculation handles quantity, item and receipt discounts once', () => {
  const c = subject();
  const result = c.calculateReceipt_({paymentTotalSatang:25500,receiptDiscountSatang:1500,receiptTaxSatang:0,receiptTaxMode:'none',roundingSatang:0},[
    {quantity:2,unitPriceSatang:10000,baseAmountSatang:20000,discountSatang:1000,taxSatang:0,taxMode:'none',finalAmountSatang:null},
    {quantity:1,unitPriceSatang:7000,baseAmountSatang:7000,discountSatang:0,taxSatang:0,taxMode:'none',finalAmountSatang:null}
  ]);
  assert.equal(result.itemSubtotalSatang,26000);
  assert.equal(result.calculatedTotalSatang,24500);
  assert.equal(result.differenceSatang,1000);
  assert.equal(result.reconciliationStatus,'mismatch');
});

test('signed and unsigned discounts normalize to one reduction', () => {
  const c = subject();
  assert.equal(c.normalizeDiscountSatang_('10.00'),1000);
  assert.equal(c.normalizeDiscountSatang_('-10.00'),1000);
  const result=c.calculateReceipt_({paymentTotalSatang:9000,receiptDiscountSatang:-1000,receiptTaxSatang:0,receiptTaxMode:'none',roundingSatang:0},[{finalAmountSatang:10000,discountSatang:500,taxMode:'none'}]);
  assert.equal(result.itemSubtotalSatang,10000);
  assert.equal(result.calculatedTotalSatang,9000);
  assert.equal(result.reconciliationStatus,'matched');
});

test('inclusive tax is not added and exclusive tax is added exactly once', () => {
  const c=subject();
  const inclusive=c.calculateReceipt_({paymentTotalSatang:10700,receiptDiscountSatang:0,receiptTaxSatang:700,receiptTaxMode:'inclusive',roundingSatang:0},[{finalAmountSatang:10700,taxSatang:700,taxMode:'inclusive'}]);
  assert.equal(inclusive.calculatedTotalSatang,10700);
  const exclusive=c.calculateReceipt_({paymentTotalSatang:10700,receiptDiscountSatang:0,receiptTaxSatang:700,receiptTaxMode:'exclusive',roundingSatang:0},[{finalAmountSatang:10000,taxSatang:0,taxMode:'none'}]);
  assert.equal(exclusive.calculatedTotalSatang,10700);
});

test('rounding is signed and unknown values stay incomplete', () => {
  const c=subject();
  const rounded=c.calculateReceipt_({paymentTotalSatang:10000,receiptDiscountSatang:0,receiptTaxSatang:0,receiptTaxMode:'none',roundingSatang:-1},[{finalAmountSatang:10001,taxMode:'none'}]);
  assert.equal(rounded.reconciliationStatus,'matched');
  const unknown=c.calculateReceipt_({paymentTotalSatang:10000,receiptDiscountSatang:0,receiptTaxSatang:null,receiptTaxMode:'unknown',roundingSatang:0},[{quantity:null,unitPriceSatang:null,finalAmountSatang:null,taxMode:'unknown'}]);
  assert.equal(unknown.calculatedTotalSatang,null);
  assert.equal(unknown.differenceSatang,null);
  assert.equal(unknown.reconciliationStatus,'incomplete');
});

test('allocation uses largest remainder and always equals payment total', () => {
  const c=subject();
  const plus: ReturnType<AppServer['allocateReceiptAmounts_']>=JSON.parse(JSON.stringify(c.allocateReceiptAmounts_([{lineNo:1,categoryId:'a',finalAmountSatang:100},{lineNo:2,categoryId:'b',finalAmountSatang:100},{lineNo:3,categoryId:'c',finalAmountSatang:100}],301)));
  assert.deepEqual(plus.map(x=>x.allocatedAdjustmentSatang),[1,0,0]);
  assert.equal(plus.reduce((sum,x)=>sum+x.allocatedAmountSatang,0),301);
  const minus: ReturnType<AppServer['allocateReceiptAmounts_']>=JSON.parse(JSON.stringify(c.allocateReceiptAmounts_([{lineNo:1,categoryId:'a',finalAmountSatang:100},{lineNo:2,categoryId:'b',finalAmountSatang:100},{lineNo:3,categoryId:'c',finalAmountSatang:100}],299)));
  assert.deepEqual(minus.map(x=>x.allocatedAdjustmentSatang),[-1,0,0]);
  assert.equal(minus.reduce((sum,x)=>sum+x.allocatedAmountSatang,0),299);
});

test('allocation does not invent items for an empty receipt', () => {
  const c=subject();
  assert.deepEqual(JSON.parse(JSON.stringify(c.allocateReceiptAmounts_([],1000))),[]);
});

test('online order keeps product coupon and shipping discount separate', () => {
  const c = subject();
  const result: ReturnType<AppServer['calculateOrderAllocation_']> = JSON.parse(JSON.stringify(c.calculateOrderAllocation_({
    paymentTotalSatang: 28100,
    orderDiscountSatang: 7800,
    shippingFeeSatang: 7700,
    shippingDiscountSatang: 3800,
    receiptTaxSatang: 0,
    receiptTaxMode: 'none',
    receiptTaxScope: 'products_only',
    roundingSatang: 0,
    shippingCategoryByBusiness: { shop: 'shop-shipping' }
  }, [{ lineNo: 1, businessId: 'shop', categoryId: 'shop-stock', finalAmountSatang: 32000,
    orderDiscountEligible: true, shippingEligible: true }])));

  assert.equal(result.calculatedTotalSatang, 28100);
  assert.deepEqual(result.rows.map((row) => [row.lineKind, row.allocatedAmountSatang]), [
    ['product', 24200], ['shipping', 3900]
  ]);
  assert.equal(result.rows[0].orderDiscountAllocatedSatang, 7800);
  assert.equal(result.rows[1].categoryId, 'shop-shipping');
});

test('shipping edge cases include free, only, and absent shipping without zero rows', () => {
  const c = subject();
  const item = { lineNo: 1, businessId: 'shop', categoryId: 'stock', finalAmountSatang: 32000,
    orderDiscountEligible: true, shippingEligible: true };
  const base = { receiptTaxSatang: 0, receiptTaxMode: 'none', receiptTaxScope: 'products_only',
    roundingSatang: 0, shippingCategoryByBusiness: { shop: 'shipping' } };
  const free = c.calculateOrderAllocation_(Object.assign({}, base, { paymentTotalSatang: 24200,
    orderDiscountSatang: 7800, shippingFeeSatang: 7700, shippingDiscountSatang: 7700 }), [item]);
  const only = c.calculateOrderAllocation_(Object.assign({}, base, { paymentTotalSatang: 39700,
    orderDiscountSatang: 0, shippingFeeSatang: 7700, shippingDiscountSatang: 0 }), [item]);
  const absent = c.calculateOrderAllocation_(Object.assign({}, base, { paymentTotalSatang: 24200,
    orderDiscountSatang: 7800, shippingFeeSatang: 0, shippingDiscountSatang: 0 }), [item]);
  assert.equal(free.rows.length, 1);
  assert.deepEqual(only.rows.map((row) => row.allocatedAmountSatang), [32000, 7700]);
  assert.equal(absent.rows.length, 1);
});

test('discount API alias is compatible once and conflicting values fail', () => {
  const c = subject();
  assert.equal(c.resolveOrderDiscountSatang_({ receiptDiscountSatang: 7800 }), 7800);
  assert.equal(c.resolveOrderDiscountSatang_({ orderDiscountSatang: 7800, receiptDiscountSatang: 7800 }), 7800);
  assert.throws(() => c.resolveOrderDiscountSatang_({ orderDiscountSatang: 7800, receiptDiscountSatang: 11600 }),
    /conflict/i);
});

test('net shipping uses post-discount product weights and requires an owner when basis is zero', () => {
  const c = subject();
  const summary = { paymentTotalSatang: 1001, orderDiscountSatang: 1000, shippingFeeSatang: 1001,
    shippingDiscountSatang: 0, receiptTaxSatang: 0, receiptTaxMode: 'none', receiptTaxScope: 'products_only',
    roundingSatang: 0, shippingCategoryByBusiness: { a: 'a-ship', b: 'b-ship' } };
  const items = [
    { lineNo: 1, businessId: 'a', categoryId: 'a-item', finalAmountSatang: 500,
      orderDiscountEligible: true, shippingEligible: true },
    { lineNo: 2, businessId: 'b', categoryId: 'b-item', finalAmountSatang: 500,
      orderDiscountEligible: true, shippingEligible: true }
  ];
  assert.throws(() => c.calculateOrderAllocation_(summary, items), /shipping business/i);
  const assigned = c.calculateOrderAllocation_(Object.assign({}, summary, { zeroBasisShippingBusinessId: 'b' }), items);
  assert.deepEqual(assigned.rows.map((row) => [row.businessId, row.lineKind, row.allocatedAmountSatang]), [
    ['a', 'product', 0], ['b', 'product', 0], ['b', 'shipping', 1001]
  ]);
});

test('exclusive tax and signed rounding allocate once across multiple businesses', () => {
  const c = subject();
  const result = c.calculateOrderAllocation_({ paymentTotalSatang: 329,
    orderDiscountSatang: 0, shippingFeeSatang: 100, shippingDiscountSatang: 0,
    receiptTaxSatang: 30, receiptTaxMode: 'exclusive', receiptTaxScope: 'all_charges', roundingSatang: -1,
    shippingCategoryByBusiness: { a: 'a-ship', b: 'b-ship' } }, [
    { lineNo: 1, businessId: 'a', categoryId: 'a-item', finalAmountSatang: 100,
      orderDiscountEligible: true, shippingEligible: true },
    { lineNo: 2, businessId: 'b', categoryId: 'b-item', finalAmountSatang: 100,
      orderDiscountEligible: true, shippingEligible: true }
  ]);
  assert.equal(result.rows.reduce((sum, row) => sum + row.allocatedAmountSatang, 0), 329);
  assert.equal(result.childTotals.reduce((sum, child) => sum + child.amountSatang, 0), 329);
  assert.equal(result.calculatedTotalSatang, 329);
});

test('rounding uses the pre-tax basis independently of external tax', () => {
  const c = subject();
  const result = c.calculateOrderAllocation_({ paymentTotalSatang: 20702, orderDiscountSatang: 0,
    shippingFeeSatang: 10001, shippingDiscountSatang: 0, receiptTaxSatang: 700,
    receiptTaxMode: 'exclusive', receiptTaxScope: 'products_only', roundingSatang: 1,
    shippingCategoryByBusiness: { a: 'shipping' } },
  [{ lineNo: 1, businessId: 'a', categoryId: 'stock', finalAmountSatang: 10000 }]);
  assert.deepEqual(result.rows.map(row => row.allocatedAmountSatang), [10700, 10002]);
});

test('order rejects negative taxes and unsafe aggregate amounts', () => {
  const c = subject();
  const summary = { paymentTotalSatang: 100, orderDiscountSatang: 0, shippingFeeSatang: 200,
    shippingDiscountSatang: 0, receiptTaxSatang: -200, receiptTaxMode: 'exclusive',
    receiptTaxScope: 'products_only', roundingSatang: 0, shippingCategoryByBusiness: { a: 'shipping' } };
  assert.throws(() => c.calculateOrderAllocation_(summary, [{ businessId: 'a', categoryId: 'stock', finalAmountSatang: 100 }]));
  assert.throws(() => c.calculateOrderAllocation_({ ...summary, receiptTaxSatang: 0 },
    [{ businessId: 'a', categoryId: 'stock', finalAmountSatang: Number.MAX_SAFE_INTEGER }]));
});
