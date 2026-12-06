import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { loadAppsScript } from './helpers/apps-script-env.ts';

test('save normalization does not turn a divisible line total into a unit price', () => {
  const context = loadAppsScript([path.resolve(import.meta.dirname, '../dist/TransactionService.js')]);
  // Only the receipt fields the normalization reads.
  const payload = context.normalizeReceiptPayload_({ receiptSummary: {}, items: [{
    quantity: 2, unitPriceSatang: null, baseAmountSatang: null, finalAmountSatang: 6600,
    discountSatang: 0, taxSatang: 0, taxMode: 'none'
  // Cast: a partial fixture with only the fields this test reads.
  }] } as unknown as TransactionPayload);

  assert.equal(payload.items![0].unitPriceSatang, null);
  assert.equal(payload.items![0].baseAmountSatang, null);
  assert.equal(payload.items![0].finalAmountSatang, 6600);
});
