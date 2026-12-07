import assert from 'node:assert/strict';
import test from 'node:test';
import { openApp } from '../helpers/live-page.ts';
import type { Page } from 'playwright';

// A photo saved without analysis: the file is on the transaction row only, with no receipts row or line items.
const URL = 'https://drive.google.com/file/d/photo-file/view';
async function openListed(page: Page, id: string, date: string) {
  const item = await page.evaluate(async ([id, date]) => ((await apiRequest('listTransactions', [{ from: date, to: date, businessId: 'ALL' }])) as ApiSuccess<TransactionList>).data.items.find((entry: ClientTransaction) => entry.id === id), [id, date]);
  await page.evaluate((entry) => showTransactionForm(entry!), item);
  await page.waitForTimeout(200);
}

test('a transaction saved with a photo but no analysis shows its saved image in the form, loaded through getReceiptImage', async () => {
  const asked: unknown[] = [];
  const { page, browser } = await openApp({
    seed: (server) => server.appendRow_('transactions', { id: 'ph1', businessId: 'household', type: 'expense', date: '2026-10-12', amount: 250, categoryId: 'hh_food', vendor: 'ร้าน', note: '',
      paymentMethod: 'cash', inputMethod: 'photo', receiptFileId: 'photo-file', receiptUrl: URL, receiptId: '', createdBy: 'owner@example.com', createdAt: '2026-10-12T10:00:00+07:00',
      updatedAt: 'uph1', status: 'active', requestId: '33333333-3333-4333-8333-333333333333', commitState: 'committed', installmentMonths: 0 }),
    intercept: (name, args, server) => {
      if (name !== 'getReceiptImage') return undefined;
      asked.push(args[0]);
      // Cast: a Drive fake with only the calls getReceiptImage makes.
      (server as unknown as { DriveApp: unknown }).DriveApp = { getFileById: () => ({ getBlob: () => ({ getContentType: () => 'image/jpeg', getBytes: () => [255, 216, 255] }) }) };
      return undefined;
    }
  });
  const driveRequests: string[] = [];
  page.on('request', (request) => { if (/drive.google.com/.test(request.url())) driveRequests.push(request.url()); });
  try {
    await openListed(page, 'ph1', '2026-10-12');
    assert.equal(await page.isVisible('#receipt-reference'), true);
    assert.equal(await page.textContent('#receipt-reference-label'), 'ใบเสร็จ (ดูอย่างเดียว)');
    assert.equal(await page.getAttribute('#receipt-reference', 'href'), URL);
    await page.waitForFunction(() => (document.getElementById('receipt-reference-image') as HTMLImageElement).src.startsWith('data:image/jpeg;base64,'));
    assert.deepEqual(asked, [{ transactionId: 'ph1', index: 0 }]);
    assert.deepEqual(driveRequests, []);
    // A photo alone cannot take another one yet (updateTransaction refuses it), so no new photo can be picked.
    assert.deepEqual(await Promise.all(['#receipt-select', '#receipt-capture'].map((selector) => page.isVisible(selector))), [false, false]);
    // A new form clears the reference and offers the buttons again.
    await page.evaluate(() => { crypto.randomUUID = () => '123e4567-e89b-42d3-a456-426614174000'; return showTransactionForm(null); });
    assert.equal(await page.isVisible('#receipt-reference'), false);
    assert.deepEqual(await Promise.all(['#receipt-select', '#receipt-capture'].map((selector) => page.isVisible(selector))), [true, true]);
  } finally {
    await browser.close();
  }
});

test('a saved transaction without a photo still offers picking one', async () => {
  const { page, browser } = await openApp({
    seed: (server) => server.appendRow_('transactions', { id: 'np1', businessId: 'household', type: 'expense', date: '2026-10-12', amount: 80, categoryId: 'hh_food', vendor: '', note: '',
      paymentMethod: 'cash', inputMethod: 'manual', receiptFileId: '', receiptUrl: '', receiptId: '', createdBy: 'owner@example.com', createdAt: '2026-10-12T10:00:00+07:00',
      updatedAt: 'unp1', status: 'active', requestId: '44444444-4444-4444-8444-444444444444', commitState: 'committed', installmentMonths: 0 })
  });
  try {
    await openListed(page, 'np1', '2026-10-12');
    assert.deepEqual(await Promise.all(['#receipt-reference', '#receipt-select', '#receipt-capture'].map((selector) => page.isVisible(selector))), [false, true, true]);
  } finally {
    await browser.close();
  }
});

test('a photo-only transaction with several images shows the first with the count, and the viewer opens all of them', async () => {
  const { page, browser } = await openApp({
    seed: (server) => server.appendRow_('transactions', { id: 'ph2', businessId: 'household', type: 'expense', date: '2026-10-12', amount: 300, categoryId: 'hh_food', vendor: '', note: '',
      paymentMethod: 'cash', inputMethod: 'photo', receiptFileId: 'f1,f2', receiptUrl: URL + ',' + URL.replace('photo-file', 'photo-file-2'), receiptId: '', createdBy: 'owner@example.com', createdAt: '2026-10-12T10:00:00+07:00',
      updatedAt: 'uph2', status: 'active', requestId: '55555555-5555-4555-8555-555555555555', commitState: 'committed', installmentMonths: 0 })
  });
  try {
    await openListed(page, 'ph2', '2026-10-12');
    assert.equal(await page.textContent('#receipt-reference-label'), 'ใบเสร็จ (ดูอย่างเดียว) 📷2');
    assert.deepEqual(await Promise.all(['#receipt-select', '#receipt-capture'].map((selector) => page.isVisible(selector))), [false, false]);
    await page.click('#receipt-reference');
    assert.deepEqual(await page.evaluate(() => receiptViewer && receiptViewer.images.map((image) => image.source)), [{ transactionId: 'ph2', index: 0 }, { transactionId: 'ph2', index: 1 }]);
  } finally {
    await browser.close();
  }
});
