import assert from 'node:assert/strict';
import test from 'node:test';
import { openApp, type LiveServer } from '../helpers/live-page.ts';

const URL = 'https://drive.google.com/file/d/img-one/view';

// A saved one-business receipt with one line, in household.
function seedReceipt(server: LiveServer) {
  // Cast: a Drive fake with only the calls getReceiptImage makes.
  (server as unknown as { DriveApp: unknown }).DriveApp = { getFileById: () => ({ getBlob: () => ({ getContentType: () => 'image/jpeg', getBytes: () => [255, 216, 255] }) }) };
  const requestId = '33333333-3333-4333-8333-333333333333';
  server.appendRow_('receipts', { id: 'rc-m1', requestId, date: '2026-10-12', vendor: 'ร้าน', paymentMethod: 'cash', receiptFileId: 'img-one', receiptUrl: URL,
    itemSubtotalSatang: 10000, receiptDiscountSatang: 0, receiptTaxSatang: 0, receiptTaxMode: 'none', roundingSatang: 0, calculatedTotalSatang: 10000, paymentTotalSatang: 10000,
    differenceSatang: 0, reconciliationStatus: 'matched', createdBy: 'owner@example.com', createdAt: '2026-10-12T10:00:00+07:00', updatedAt: 'urc-m1', status: 'active', commitState: 'committed' });
  server.appendRow_('transactions', { id: 'm1', businessId: 'household', type: 'expense', date: '2026-10-12', amount: 100, categoryId: 'hh_food', vendor: 'ร้าน', note: '', paymentMethod: 'cash',
    inputMethod: 'photo', receiptFileId: 'img-one', receiptUrl: URL, createdBy: 'owner@example.com', createdAt: '2026-10-12T10:00:00+07:00', updatedAt: 'um1',
    status: 'active', requestId, commitState: 'committed', hasLineItems: true, receiptId: 'rc-m1', paymentTotalSatang: 10000 });
  server.appendRow_('receipt_items', { id: 'ri-m1', receiptId: 'rc-m1', transactionId: 'm1', lineNo: 1, name: 'ขนม', quantity: 1, unitPriceSatang: 10000, baseAmountSatang: 10000,
    discountSatang: 0, taxSatang: 0, taxMode: 'none', businessId: 'household', categoryId: 'hh_food', finalAmountSatang: 10000, allocatedAmountSatang: 10000, source: 'ai', status: 'active',
    createdAt: 'now', updatedAt: 'now', lineKind: 'product', orderDiscountEligible: true, orderDiscountAllocatedSatang: 0, shippingEligible: true });
}

// Picks workshop and one of its categories on the saved receipt, saves, and returns what was written.
// beforeDetail: the business is picked while the receipt's lines are still loading (getTransactionDetail takes seconds on Apps Script).
async function moveSavedReceipt(beforeDetail: boolean) {
  let release!: () => void;
  const loaded = new Promise<void>((resolve) => { release = resolve; });
  const { page, browser, server, calls } = await openApp({ seed: seedReceipt,
    intercept: (name, args, live) => name === 'getTransactionDetail' && beforeDetail ? loaded.then(() => live.getTransactionDetail(args[0] as string)) : undefined });
  try {
    const item = await page.evaluate(async () => ((await apiRequest('listTransactions', [{ from: '2026-10-12', to: '2026-10-12', businessId: 'ALL' }])) as ApiSuccess<TransactionList>).data.items.find((entry: ClientTransaction) => entry.id === 'm1'));
    await page.evaluate((entry) => { void showTransactionForm(entry!); }, item);
    if (!beforeDetail) await page.waitForFunction(() => receiptImageState && receiptImageState.existingReceiptId);
    await page.click('#form-business-chips [data-value="workshop"]');
    await page.click('#form-category-chips [data-value="ws_materials"]');
    release();
    await page.waitForFunction(() => receiptImageState && receiptImageState.existingReceiptId);
    await page.click('#form-save');
    await page.waitForFunction(() => appState.screen === 'dashboard');
    const call = calls.find((entry) => entry.name === 'updateTransaction')!;
    const patch = call.args[1] as TransactionPatch;
    const active = server.readAll_('transactions').filter((row) => row.receiptId === 'rc-m1' && row.status === 'active');
    return { lines: patch.items!.map((line) => [line.businessId, line.categoryId]), rows: active.map((row) => row.businessId) };
  } finally {
    await browser.close();
  }
}

test('editing a saved one-business receipt and picking another business moves the receipt to it', async () => {
  assert.deepEqual(await moveSavedReceipt(false), { lines: [['workshop', 'ws_materials']], rows: ['workshop'] });
});

test('a business picked while the saved receipt is still loading moves the receipt once its lines arrive', async () => {
  assert.deepEqual(await moveSavedReceipt(true), { lines: [['workshop', 'ws_materials']], rows: ['workshop'] });
});
