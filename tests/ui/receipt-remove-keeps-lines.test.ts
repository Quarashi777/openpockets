import assert from 'node:assert/strict';
import test from 'node:test';
import { openApp } from '../helpers/live-page.ts';
import type { Page } from 'playwright';
import type { LiveServer } from '../helpers/live-page.ts';

// Removing the last image of a saved receipt with lines keeps the lines: only the images go.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
function seedReceipt(server: LiveServer, ids: string[]) {
  (server as LiveServer & { DriveApp: object }).DriveApp = { getFileById: () => ({ getBlob: () => ({ getContentType: () => 'image/png', getBytes: () => Array.from(PNG) }) }) };
  const urls = ids.map((id) => 'https://drive.google.com/file/d/' + id + '/view');
  const requestId = '55555555-5555-4555-8555-555555555555';
  server.appendRow_('receipts', { id: 'rc-k1', requestId, date: '2026-10-12', vendor: 'ร้าน', paymentMethod: 'cash', receiptFileId: ids.join(','), receiptUrl: urls.join(','),
    itemSubtotalSatang: 10000, receiptDiscountSatang: 0, receiptTaxSatang: 0, receiptTaxMode: 'none', roundingSatang: 0, calculatedTotalSatang: 10000, paymentTotalSatang: 10000,
    differenceSatang: 0, reconciliationStatus: 'matched', createdBy: 'owner@example.com', createdAt: '2026-10-12T10:00:00+07:00', updatedAt: 'urc-k1', status: 'active', commitState: 'committed' });
  server.appendRow_('transactions', { id: 'k1', businessId: 'household', type: 'expense', date: '2026-10-12', amount: 100, categoryId: 'hh_food', vendor: 'ร้าน', note: '', paymentMethod: 'cash',
    inputMethod: 'photo', receiptFileId: ids.join(','), receiptUrl: urls.join(','), createdBy: 'owner@example.com', createdAt: '2026-10-12T10:00:00+07:00', updatedAt: 'uk1',
    status: 'active', requestId, commitState: 'committed', hasLineItems: true, receiptId: 'rc-k1', paymentTotalSatang: 10000 });
  server.appendRow_('receipt_items', { id: 'ri-k1', receiptId: 'rc-k1', transactionId: 'k1', lineNo: 1, name: 'สินค้า', quantity: 1, unitPriceSatang: 10000, baseAmountSatang: 10000,
    discountSatang: 0, taxSatang: 0, taxMode: 'none', businessId: 'household', categoryId: 'hh_food', finalAmountSatang: 10000, allocatedAmountSatang: 10000, source: 'ai', status: 'active',
    createdAt: 'now', updatedAt: 'now', lineKind: 'product', orderDiscountEligible: true, orderDiscountAllocatedSatang: 0, shippingEligible: true });
}
async function openSaved(page: Page) {
  const item = await page.evaluate(async () => ((await apiRequest('listTransactions', [{ from: '2026-10-12', to: '2026-10-12', businessId: 'ALL' }])) as ApiSuccess<TransactionList>).data.items.find((entry: ClientTransaction) => entry.id === 'k1'));
  await page.evaluate((entry) => showTransactionForm(entry!), item);
  await page.waitForFunction(() => receiptImageState && receiptImageState.existingReceiptId && receiptImageState.detailState);
  return item!;
}
const visible = (page: Page, selectors: string[]) => Promise.all(selectors.map((selector) => page.isVisible(selector)));
const activeLines = (server: LiveServer) => server.readAll_('receipt_items').filter((item) => item.status === 'active' && item.receiptId === 'rc-k1').length;

test('ลบรูป on a saved one-image receipt keeps its lines, saves without images, and the reopened entry still edits and saves', async () => {
  const { page, browser, server, calls } = await openApp({ seed: (s) => seedReceipt(s, ['img-a']) });
  try {
    await openSaved(page);
    await page.click('#receipt-remove');
    assert.equal(await page.evaluate(() => Boolean(receiptImageState && receiptImageState.detailState)), true);
    assert.deepEqual(await visible(page, ['#receipt-details', '#receipt-preview', '#receipt-remove', '#receipt-analyze', '#receipt-select', '#receipt-capture']), [true, false, false, false, true, true]);
    assert.equal(await page.inputValue('#form-amount'), '100');
    await page.click('#form-save');
    await page.waitForFunction(() => appState.screen === 'dashboard');
    const patch = calls.filter((call) => call.name === 'updateTransaction').at(-1)!.args[1];
    assert.deepEqual(patch.receiptImages, { keep: [], add: [] });
    assert.equal(Array.isArray(patch.items) && patch.items.length, 1);
    assert.deepEqual([server.findById_('receipts', 'rc-k1')!.receiptFileId, server.findById_('receipts', 'rc-k1')!.receiptUrl], ['', '']);
    const row = server.readAll_('transactions').find((entry) => entry.receiptId === 'rc-k1' && entry.status === 'active')!;
    assert.deepEqual([row.receiptFileId, row.receiptUrl], ['', '']);
    assert.equal(activeLines(server), 1);

    // Reopened: the lines load although there is no image; no image frame, the pickers are offered, and saving works.
    const item = await page.evaluate(async () => ((await apiRequest('listTransactions', [{ from: '2026-10-12', to: '2026-10-12', businessId: 'ALL' }])) as ApiSuccess<TransactionList>).data.items.find((entry: ClientTransaction) => entry.vendor === 'ร้าน'));
    assert.equal(item!.receiptUrl, '');
    await page.evaluate((entry) => showTransactionForm(entry!), item);
    await page.waitForFunction(() => receiptImageState && receiptImageState.existingReceiptId && receiptImageState.detailState);
    assert.deepEqual(await visible(page, ['#receipt-details', '#receipt-preview', '#receipt-remove', '#receipt-reference', '#receipt-select', '#receipt-capture']), [true, false, false, false, true, true]);
    await page.fill('#form-vendor', 'ร้านใหม่');
    await page.click('#form-save');
    await page.waitForFunction(() => appState.screen === 'dashboard');
    const second = calls.filter((call) => call.name === 'updateTransaction').at(-1)!;
    assert.equal(second.args[1].receiptImages, undefined);
    assert.equal(server.findById_('receipts', 'rc-k1')!.vendor, 'ร้านใหม่');
    assert.equal(activeLines(server), 1);
  } finally {
    await browser.close();
  }
});

test('removing every image of a saved two-image receipt one by one keeps its lines', async () => {
  const { page, browser, server, calls } = await openApp({ seed: (s) => seedReceipt(s, ['img-a', 'img-b']) });
  try {
    await openSaved(page);
    await page.click('#receipt-previews .receipt-thumb:nth-child(1) .receipt-thumb-remove');
    await page.click('#receipt-remove');
    assert.equal(await page.evaluate(() => Boolean(receiptImageState && receiptImageState.detailState)), true);
    assert.equal(await page.isVisible('#receipt-details'), true);
    await page.click('#form-save');
    await page.waitForFunction(() => appState.screen === 'dashboard');
    assert.deepEqual(calls.filter((call) => call.name === 'updateTransaction').at(-1)!.args[1].receiptImages, { keep: [], add: [] });
    assert.equal(server.findById_('receipts', 'rc-k1')!.receiptFileId, '');
    assert.equal(activeLines(server), 1);
  } finally {
    await browser.close();
  }
});

test('ลบรูป on a new, unsaved receipt still clears the picture and its lines as before', async () => {
  const { page, browser } = await openApp({});
  try {
    await page.evaluate(() => { crypto.randomUUID = () => '123e4567-e89b-42d3-a456-426614174000'; showManualForm(null); receiptImageState = { images: [{ base64: 'AAAA', mimeType: 'image/jpeg', previewUrl: 'data:image/jpeg;base64,AAAA' }], previewUrl: '' } as ReceiptImageState; renderReceiptPreview(); });
    await page.click('#receipt-remove');
    assert.equal(await page.evaluate(() => receiptImageState), null);
  } finally {
    await browser.close();
  }
});

// Real JPEG drawn in the page, put on the library input the way the iPhone picker does.
async function pickOne(page: Page) {
  await page.evaluate(async () => {
    const canvas = document.createElement('canvas'); canvas.width = 40; canvas.height = 60;
    const context = canvas.getContext('2d'); context!.fillStyle = '#0f0'; context!.fillRect(0, 0, 40, 60);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
    const transfer = new DataTransfer(); transfer.items.add(new File([blob as Blob], 'shot.jpg', { type: 'image/jpeg' }));
    const input = document.getElementById('receipt-file'); (input! as HTMLInputElement).files = transfer.files; input!.dispatchEvent(new Event('change'));
  });
}

test('after every image is removed, a picked photo is added to the saved receipt without re-analysis and saves as an image edit', async () => {
  const { page, browser, server, calls } = await openApp({ seed: (s) => {
    seedReceipt(s, ['img-a']);
    // Returns only what the save path reads of the writer's reply.
    (s as unknown as { saveReceiptImages_: () => object }).saveReceiptImages_ = () => ({ file: { setTrashed() {} }, files: [{ fileId: 'new-1', url: 'https://drive.google.com/file/d/new-1/view' }], fileId: 'new-1', url: 'https://drive.google.com/file/d/new-1/view' });
  } });
  try {
    await openSaved(page);
    await page.click('#receipt-remove');
    await pickOne(page);
    await page.waitForFunction(() => receiptImageState && receiptImageState.images && receiptImageState.images.length === 1);
    assert.equal(await page.evaluate(() => Boolean(receiptImageState!.existingReceiptId && receiptImageState!.detailState)), true);
    assert.equal(calls.filter((call) => call.name === 'analyzeReceipt').length, 0);
    await page.click('#form-save');
    await page.waitForFunction(() => appState.screen === 'dashboard');
    const patch = calls.filter((call) => call.name === 'updateTransaction').at(-1)!.args[1];
    assert.deepEqual(patch.receiptImages!.keep, []);
    assert.equal(patch.receiptImages!.add.length, 1);
    assert.equal(server.findById_('receipts', 'rc-k1')!.receiptFileId, 'new-1');
    assert.equal(activeLines(server), 1);
  } finally {
    await browser.close();
  }
});

// Reopens the saved entry from a fresh list read, as the user does between saves.
async function saveAndReopen(page: Page) {
  await page.click('#form-save');
  await page.waitForFunction(() => appState.screen === 'dashboard' || !document.getElementById('form-save-error')!.hidden);
  const error = await page.evaluate(() => (document.getElementById('form-save-error')!.hidden ? '' : document.getElementById('form-save-error')!.textContent));
  assert.equal(error, '');
  await openSaved(page);
}

test('add, remove, add and remove again on a saved receipt, reopening between saves, keeps the lines every time', async () => {
  let next = 0;
  const { page, browser, server, calls } = await openApp({ seed: (s) => {
    seedReceipt(s, []);
    // Returns only what the save path reads of the writer's reply.
    (s as unknown as { saveReceiptImages_: () => object }).saveReceiptImages_ = () => { next += 1; const id = 'new-' + next; const url = 'https://drive.google.com/file/d/' + id + '/view'; return { file: { setTrashed() {} }, files: [{ fileId: id, url }], fileId: id, url }; };
  } });
  try {
    await openSaved(page);
    for (let round = 1; round <= 3; round += 1) {
      await pickOne(page);
      await page.waitForFunction(() => receiptImageState && receiptImageState.images && receiptImageState.images.length === 1);
      await saveAndReopen(page);
      assert.equal(server.findById_('receipts', 'rc-k1')!.receiptFileId, 'new-' + round, 'round ' + round + ' add');
      assert.equal(activeLines(server), 1);
      await page.click('#receipt-remove');
      await saveAndReopen(page);
      assert.deepEqual(calls.filter((call) => call.name === 'updateTransaction').at(-1)!.args[1].receiptImages, { keep: [], add: [] }, 'round ' + round + ' remove');
      assert.equal(server.findById_('receipts', 'rc-k1')!.receiptFileId, '');
      assert.equal(activeLines(server), 1);
    }
    assert.equal(calls.filter((call) => call.name === 'analyzeReceipt').length, 0);
  } finally {
    await browser.close();
  }
});

test('removing one of two saved images keeps the other and the lines, and the reopened entry shows one image', async () => {
  const { page, browser, server, calls } = await openApp({ seed: (s) => seedReceipt(s, ['img-a', 'img-b']) });
  try {
    await openSaved(page);
    await page.click('#receipt-previews .receipt-thumb:nth-child(1) .receipt-thumb-remove');
    await saveAndReopen(page);
    assert.deepEqual(calls.filter((call) => call.name === 'updateTransaction').at(-1)!.args[1].receiptImages, { keep: ['img-b'], add: [] });
    assert.equal(server.findById_('receipts', 'rc-k1')!.receiptFileId, 'img-b');
    assert.equal(activeLines(server), 1);
    assert.equal(await page.evaluate(() => receiptImageState!.images!.length), 1);
  } finally {
    await browser.close();
  }
});
