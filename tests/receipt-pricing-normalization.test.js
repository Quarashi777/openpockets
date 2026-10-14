const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { loadAppsScript } = require('./helpers/apps-script-env');

test('save normalization does not turn a divisible line total into a unit price', () => {
  const context = loadAppsScript([path.resolve(__dirname, '../src/TransactionService.gs')]);
  const payload = context.normalizeReceiptPayload_({ receiptSummary: {}, items: [{
    quantity: 2, unitPriceSatang: null, baseAmountSatang: null, finalAmountSatang: 6600,
    discountSatang: 0, taxSatang: 0, taxMode: 'none'
  }] });

  assert.equal(payload.items[0].unitPriceSatang, null);
  assert.equal(payload.items[0].baseAmountSatang, null);
  assert.equal(payload.items[0].finalAmountSatang, 6600);
});
