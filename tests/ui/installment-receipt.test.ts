import assert from 'node:assert/strict';
import test from 'node:test';
import { openApp } from '../helpers/live-page.ts';
import type { LiveServer } from '../helpers/live-page.ts';
import type { Page } from 'playwright';

const URL = 'https://drive.google.com/file/d/receipt-file/view';
// A card receipt of 18,963 split into 3: the first row holds the receipt, the others only share request_id.
function seedInstallments(server: LiveServer) {
  server.appendRow_('receipts', { id: 'rc1', requestId: '11111111-1111-4111-8111-111111111111', date: '2026-10-13', vendor: 'Nintendo Official Store', paymentMethod: 'card', receiptFileId: 'receipt-file', receiptUrl: URL,
    itemSubtotalSatang: 1896300, receiptDiscountSatang: 0, receiptTaxSatang: 0, receiptTaxMode: 'none', roundingSatang: 0, calculatedTotalSatang: 1896300, paymentTotalSatang: 1896300,
    differenceSatang: 0, reconciliationStatus: 'matched', createdBy: 'owner@example.com', createdAt: '2026-10-13T10:00:00+07:00', updatedAt: 'urc1', status: 'active', commitState: 'committed' });
  const row = (id: string, date: string, extra?: RowPatch<TransactionRow>) => server.appendRow_('transactions', Object.assign({ id, businessId: 'household', type: 'expense', date, amount: 6321, categoryId: 'hh_food', vendor: 'Nintendo Official Store',
    paymentMethod: 'card', inputMethod: 'manual', receiptFileId: '', receiptUrl: '', createdBy: 'owner@example.com', createdAt: '2026-10-13T10:00:00+07:00', updatedAt: 'u' + id,
    status: 'active', requestId: '11111111-1111-4111-8111-111111111111', commitState: 'committed', installmentMonths: 3 }, extra));
  row('n1', '2026-10-13', { note: '01/03 ผ่อนจ่าย3เดือน 6,321/18,963', inputMethod: 'photo', receiptFileId: 'receipt-file', receiptUrl: URL, receiptId: 'rc1', hasLineItems: true,
    itemSubtotalSatang: 1896300, receiptDiscountSatang: 0, receiptTaxSatang: 0, receiptTaxMode: 'none', roundingSatang: 0, calculatedTotalSatang: 1896300, paymentTotalSatang: 1896300, differenceSatang: 0, reconciliationStatus: 'matched' });
  row('n2', '2026-11-13', { note: '02/03 ผ่อนจ่าย3เดือน 12,642/18,963' });
  server.appendRow_('receipt_items', { id: 'ri1', receiptId: 'rc1', transactionId: 'n1', lineNo: 1, name: 'Nintendo Switch', quantity: 1, unitPriceSatang: 1896300, baseAmountSatang: 1896300,
    discountSatang: 0, taxSatang: 0, taxMode: 'none', businessId: 'household', categoryId: 'hh_food', finalAmountSatang: 1896300, allocatedAmountSatang: 1896300, source: 'ai', status: 'active',
    createdAt: 'now', updatedAt: 'now', lineKind: 'product', orderDiscountEligible: true, orderDiscountAllocatedSatang: 0, shippingEligible: true });
}

function seedPlainReceipt(server: LiveServer) {
  server.appendRow_('receipts', { id: 'rc2', requestId: '22222222-2222-4222-8222-222222222222', date: '2026-10-12', vendor: 'ร้านปกติ', paymentMethod: 'cash', receiptFileId: 'plain-file', receiptUrl: 'https://drive.google.com/file/d/plain-file/view',
    itemSubtotalSatang: 10000, receiptDiscountSatang: 0, receiptTaxSatang: 0, receiptTaxMode: 'none', roundingSatang: 0, calculatedTotalSatang: 10000, paymentTotalSatang: 10000,
    differenceSatang: 0, reconciliationStatus: 'matched', createdBy: 'owner@example.com', createdAt: '2026-10-12T10:00:00+07:00', updatedAt: 'urc2', status: 'active', commitState: 'committed' });
  server.appendRow_('transactions', { id: 'p1', businessId: 'household', type: 'expense', date: '2026-10-12', amount: 100, categoryId: 'hh_food', vendor: 'ร้านปกติ', note: '', paymentMethod: 'cash',
    inputMethod: 'photo', receiptFileId: 'plain-file', receiptUrl: 'https://drive.google.com/file/d/plain-file/view', createdBy: 'owner@example.com', createdAt: '2026-10-12T10:00:00+07:00', updatedAt: 'up1',
    status: 'active', requestId: '22222222-2222-4222-8222-222222222222', commitState: 'committed', hasLineItems: true, receiptId: 'rc2', paymentTotalSatang: 10000 });
  server.appendRow_('receipt_items', { id: 'ri2', receiptId: 'rc2', transactionId: 'p1', lineNo: 1, name: 'ข้าวสาร', quantity: 1, unitPriceSatang: 10000, baseAmountSatang: 10000,
    discountSatang: 0, taxSatang: 0, taxMode: 'none', businessId: 'household', categoryId: 'hh_food', finalAmountSatang: 10000, allocatedAmountSatang: 10000, source: 'ai', status: 'active',
    createdAt: 'now', updatedAt: 'now', lineKind: 'product', orderDiscountEligible: true, orderDiscountAllocatedSatang: 0, shippingEligible: true });
}

const RECEIPT_CONTROLS = ['#receipt-select', '#receipt-capture', '#receipt-analyze', '#receipt-remove', '#receipt-details'];
async function openListed(page: Page, id: string, date: string) {
  const item = await page.evaluate(async ([id, date]) => ((await apiRequest('listTransactions', [{ from: date, to: date, businessId: 'ALL' }])) as ApiSuccess<TransactionList>).data.items.find((entry: ClientTransaction) => entry.id === id), [id, date]);
  await page.evaluate((entry) => { crypto.randomUUID = () => '123e4567-e89b-42d3-a456-426614174000'; return showTransactionForm(entry!); }, item);
  await page.waitForTimeout(200);
}
const visible = (page: Page, selectors: string[]) => Promise.all(selectors.map((selector) => page.isVisible(selector)));

test('installment rows show their receipt read-only, saving the first keeps 6,321, and a plain receipt is unchanged', async () => {
  const { page, browser, server } = await openApp({ seed: (server) => { seedInstallments(server); seedPlainReceipt(server); } });
  try {
    await openListed(page, 'n1', '2026-10-13');
    assert.deepEqual(await visible(page, ['#receipt-reference', '#form-installment', ...RECEIPT_CONTROLS]), [true, false, false, false, false, false, false]);
    assert.equal(await page.textContent('#receipt-reference-label'), 'ใบเสร็จ (ดูอย่างเดียว)');
    // A one-image receipt opens the in-app viewer too, keeping its Drive link.
    await page.click('#receipt-reference');
    assert.equal(await page.textContent('#receipt-viewer-count'), '1/1');
    assert.equal(await page.isVisible('#receipt-viewer-open'), true);
    await page.click('#receipt-viewer-close');
    assert.equal(await page.inputValue('#form-amount'), '6321');
    await page.fill('#form-vendor', 'Nintendo');
    await page.click('#form-save');
    await page.waitForFunction(() => appState.screen === 'dashboard');
    const first = server.findById_('transactions', 'n1');
    assert.deepEqual([first!.amount, first!.vendor, first!.receiptId], [6321, 'Nintendo', 'rc1']);
    assert.equal(server.readAll_('receipt_items').filter((item) => item.status === 'active' && item.receiptId === 'rc1').length, 1);

    await openListed(page, 'n2', '2026-11-13');
    assert.deepEqual(await visible(page, ['#receipt-reference', '#form-installment', ...RECEIPT_CONTROLS]), [true, false, false, false, false, false, false]);
    assert.equal(await page.textContent('#receipt-reference-label'), 'ใบเสร็จของงวดที่ 1 (ดูอย่างเดียว)');

    await openListed(page, 'p1', '2026-10-12');
    assert.deepEqual(await visible(page, ['#receipt-reference', '#receipt-select', '#receipt-remove', '#receipt-details']), [false, true, true, true]);
    assert.equal(await page.inputValue('#form-amount'), '100');
  } finally {
    await browser.close();
  }
});

test('saved receipt thumbnails load through getReceiptImage by transaction, never from drive.google.com', async () => {
  const asked: unknown[] = [];
  const { page, browser } = await openApp({
    seed: (server) => { seedInstallments(server); seedPlainReceipt(server); },
    intercept: (name, args, server) => {
      if (name !== 'getReceiptImage') return undefined;
      asked.push(args[0]);
      // Cast: a Drive fake with only the calls getReceiptImage makes.
      (server as unknown as { DriveApp: unknown }).DriveApp = { getFileById: () => ({ getBlob: () => ({ getContentType: () => 'image/png', getBytes: () => [137, 80, 78, 71] }) }) };
      return undefined;
    }
  });
  const driveRequests: string[] = [];
  page.on('request', (request) => { if (/drive.google.com/.test(request.url())) driveRequests.push(request.url()); });
  try {
    await openListed(page, 'n2', '2026-11-13');
    await page.waitForFunction(() => (document.getElementById('receipt-reference-image') as HTMLImageElement).src.startsWith('data:image/png;base64,'));
    await openListed(page, 'p1', '2026-10-12');
    await page.waitForFunction(() => (document.getElementById('receipt-preview') as HTMLImageElement).src.startsWith('data:image/png;base64,'));
    assert.deepEqual(asked, [{ transactionId: 'n2', index: 0 }, { transactionId: 'p1', index: 0 }]);
    assert.deepEqual(driveRequests, []);
  } finally {
    await browser.close();
  }
});
