import assert from 'node:assert/strict';
import test from 'node:test';
import { openApp } from '../helpers/live-page.ts';
import type { Page } from 'playwright';
import type { LiveServer } from '../helpers/live-page.ts';

// A saved receipt with lines but no image, read back from the server, then given a photo: the photo is added to it.
const today = '2026-10-11';
function seed(server: LiveServer) {
  const requestId = '66666666-6666-4666-8666-666666666666';
  server.appendRow_('receipts', { id: 'rc-z', requestId, date: today, vendor: 'ร้าน', paymentMethod: 'cash', receiptFileId: '', receiptUrl: '',
    itemSubtotalSatang: 1200, receiptDiscountSatang: 0, receiptTaxSatang: 0, receiptTaxMode: 'none', roundingSatang: 0, calculatedTotalSatang: 1200, paymentTotalSatang: 1200,
    differenceSatang: 0, reconciliationStatus: 'matched', createdBy: 'owner@example.com', createdAt: today + 'T10:00:00+07:00', updatedAt: 'urc-z', status: 'active', commitState: 'committed',
    shippingFeeSatang: 0, shippingDiscountSatang: 0, couponScope: 'none', paymentStatus: 'confirmed', receiptTaxScope: 'none',
    shippingAllocationJson: '{"version":1,"categoryByBusiness":{},"zeroBasisBusinessId":""}' });
  server.appendRow_('transactions', { id: 'z1', businessId: 'household', type: 'expense', date: today, amount: 12, categoryId: 'hh_food', vendor: 'ร้าน', note: '', paymentMethod: 'cash',
    inputMethod: 'photo', receiptFileId: '', receiptUrl: '', createdBy: 'owner@example.com', createdAt: today + 'T10:00:00+07:00', updatedAt: 'uz1',
    status: 'active', requestId, commitState: 'committed', hasLineItems: true, receiptId: 'rc-z', paymentTotalSatang: 1200 });
  server.appendRow_('receipt_items', { id: 'ri-z', receiptId: 'rc-z', transactionId: 'z1', lineNo: 1, name: 'น้ำแร่', quantity: 1, unitPriceSatang: 1200, baseAmountSatang: 1200,
    discountSatang: 0, taxSatang: 0, taxMode: 'none', businessId: 'household', categoryId: 'hh_food', finalAmountSatang: 1200, allocatedAmountSatang: 1200, source: 'ai', status: 'active',
    createdAt: 'now', updatedAt: 'now', lineKind: 'product', orderDiscountEligible: true, orderDiscountAllocatedSatang: 0, shippingEligible: true });
  (server as unknown as { saveReceiptImages_: () => object }).saveReceiptImages_ = () => ({ file: { setTrashed() {} }, files: [{ fileId: 'new-1', url: 'https://drive.google.com/file/d/new-1/view' }], fileId: 'new-1', url: 'https://drive.google.com/file/d/new-1/view' });
}
async function pickOne(page: Page) {
  await page.evaluate(async () => {
    const canvas = document.createElement('canvas'); canvas.width = 40; canvas.height = 60;
    const context = canvas.getContext('2d'); context!.fillStyle = '#0f0'; context!.fillRect(0, 0, 40, 60);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
    const transfer = new DataTransfer(); transfer.items.add(new File([blob as Blob], 'shot.jpg', { type: 'image/jpeg' }));
    const input = document.getElementById('receipt-file'); (input! as HTMLInputElement).files = transfer.files; input!.dispatchEvent(new Event('change'));
  });
}

test('a saved receipt with no image, opened from the list, takes a picked photo as an image edit and keeps its lines', async () => {
  const { page, browser, server, calls } = await openApp({ seed });
  try {
    await page.click('#bottom-nav button[data-screen=transactions]');
    await page.waitForFunction(() => document.getElementById('status')!.hidden && document.querySelectorAll('#transaction-list .transaction-entry').length > 1);
    await page.click('#transaction-list .transaction-entry:has-text("น้ำแร่")');
    await page.waitForFunction(() => receiptImageState && receiptImageState.detailState);
    await pickOne(page);
    await page.waitForFunction(() => receiptImageState && receiptImageState.images && receiptImageState.images.length === 1);
    await page.click('#form-save');
    await page.waitForFunction(() => appState.screen === 'dashboard' || !document.getElementById('form-save-error')!.hidden);
    const patch = calls.filter((call) => call.name === 'updateTransaction').at(-1)!.args[1];
    assert.equal(await page.evaluate(() => document.getElementById('form-save-error')!.hidden ? '' : document.getElementById('form-save-error')!.textContent), '');
    assert.equal(server.findById_('receipts', 'rc-z')!.receiptFileId, 'new-1');
    assert.equal(server.readAll_('receipt_items').filter((item) => item.status === 'active' && item.receiptId === 'rc-z').length, 1);
    assert.equal(calls.filter((call) => call.name === 'analyzeReceipt').length, 0);
  } finally {
    await browser.close();
  }
});


type DetailReply = 'fail' | 'ok' | Promise<void>;
// Each getTransactionDetail call takes the next reply: 'fail' answers an error, a Promise holds the real answer until it settles.
function detailReplies(replies: DetailReply[]) {
  return async (name: string) => {
    if (name !== 'getTransactionDetail') return undefined;
    const reply = replies.shift() || 'ok';
    if (reply === 'fail') return { ok: false, error: { code: 'INTERNAL_ERROR', message: 'x' } };
    if (reply !== 'ok') await reply;
    return undefined;
  };
}
async function openFromList(page: Page) {
  await page.click('#bottom-nav button[data-screen=transactions]');
  await page.waitForFunction(() => document.getElementById('status')!.hidden && document.querySelectorAll('#transaction-list .transaction-entry').length > 1);
  await page.click('#transaction-list .transaction-entry:has-text("น้ำแร่")');
}
const controls = (page: Page) => page.evaluate(() => ['receipt-select', 'receipt-capture', 'form-save'].map((id) => (document.getElementById(id) as HTMLButtonElement).disabled));

test('when the saved receipt cannot be loaded, after one automatic retry, photos and saving are blocked and the message stays until a reload works', async () => {
  const { page, browser, server, calls } = await openApp({ seed, intercept: detailReplies(['fail', 'fail', 'ok']) });
  try {
    await openFromList(page);
    await page.waitForSelector('#receipt-load-error:not([hidden])');
    assert.equal(calls.filter((call) => call.name === 'getTransactionDetail').length, 2);
    assert.match(await page.textContent('#receipt-load-error') || '', /ไม่สามารถโหลดใบเสร็จได้/);
    assert.deepEqual(await controls(page), [true, true, true]);
    // A photo that still reaches the picker is not analyzed as a new receipt, and nothing is saved.
    await pickOne(page);
    await page.waitForTimeout(300);
    await page.evaluate(() => submitManualForm({ preventDefault() {} }));
    await page.waitForTimeout(300);
    assert.equal(calls.filter((call) => call.name === 'analyzeReceipt' || call.name === 'updateTransaction').length, 0);
    assert.equal(await page.isVisible('#receipt-load-error'), true);
    await page.click('#receipt-load-retry');
    await page.waitForFunction(() => receiptImageState && receiptImageState.existingReceiptId && receiptImageState.detailState);
    assert.equal(await page.isVisible('#receipt-load-error'), false);
    assert.deepEqual(await controls(page), [false, false, false]);
    assert.equal(server.readAll_('receipt_items').filter((item) => item.status === 'active' && item.receiptId === 'rc-z').length, 1);
  } finally {
    await browser.close();
  }
});

test('a single failed load of the saved receipt is retried once automatically and the form works as usual', async () => {
  const { page, browser, calls } = await openApp({ seed, intercept: detailReplies(['fail', 'ok']) });
  try {
    await openFromList(page);
    await page.waitForFunction(() => receiptImageState && receiptImageState.existingReceiptId && receiptImageState.detailState);
    assert.equal(calls.filter((call) => call.name === 'getTransactionDetail').length, 2);
    assert.equal(await page.isVisible('#receipt-load-error'), false);
    assert.deepEqual(await controls(page), [false, false, false]);
  } finally {
    await browser.close();
  }
});

test('while the saved receipt is loading the photo buttons wait, and a photo picked meanwhile is added once the lines are in', async () => {
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  const { page, browser, server, calls } = await openApp({ seed, intercept: detailReplies([held]) });
  try {
    await openFromList(page);
    await page.waitForFunction(() => (document.getElementById('receipt-select') as HTMLButtonElement).disabled);
    assert.deepEqual(await controls(page), [true, true, true]);
    await pickOne(page);
    await page.waitForTimeout(300);
    release();
    await page.waitForFunction(() => receiptImageState && receiptImageState.existingReceiptId && receiptImageState.images && receiptImageState.images.length === 1);
    assert.deepEqual(await controls(page), [false, false, false]);
    await page.click('#form-save');
    await page.waitForFunction(() => appState.screen === 'dashboard');
    assert.equal(calls.filter((call) => call.name === 'analyzeReceipt').length, 0);
    assert.equal(server.findById_('receipts', 'rc-z')!.receiptFileId, 'new-1');
  } finally {
    await browser.close();
  }
});

test('a new entry opened after a failed load starts with the photo buttons and the save available and no load message', async () => {
  const { page, browser } = await openApp({ seed, intercept: detailReplies(['fail', 'fail']) });
  try {
    await openFromList(page);
    await page.waitForSelector('#receipt-load-error:not([hidden])');
    await page.evaluate(() => { crypto.randomUUID = () => '123e4567-e89b-42d3-a456-426614174000'; showManualForm(null); });
    assert.equal(await page.isVisible('#receipt-load-error'), false);
    assert.deepEqual(await controls(page), [false, false, false]);
  } finally {
    await browser.close();
  }
});
