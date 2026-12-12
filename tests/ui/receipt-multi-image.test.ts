import assert from 'node:assert/strict';
import test from 'node:test';
import { openApp } from '../helpers/live-page.ts';
import type { Page } from 'playwright';
import type { ApiCall, LiveServer } from '../helpers/live-page.ts';

// Two or three images of one receipt: picking, analysis in one request, the overlap warning, saving in order,
// the list badge, the viewer and editing the images of a saved receipt. One image must behave as before.
const URLS = ['https://drive.google.com/file/d/img-one/view', 'https://drive.google.com/file/d/img-two/view'];

// Stands in for Drive: each stored file is a real 1x1 PNG followed by its id, so every image decodes and differs.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const fileBytes = (id: string) => Buffer.concat([PNG, Buffer.from(id)]);
function fakeDrive(server: LiveServer) {
  (server as LiveServer & { DriveApp: object }).DriveApp = { getFileById: (id: string) => ({ getBlob: () => ({ getContentType: () => 'image/png', getBytes: () => Array.from(fileBytes(id)) }) }) };
}
const imageSrc = (id: string) => 'data:image/png;base64,' + fileBytes(id).toString('base64');

function seedReceipt(server: LiveServer, id: string, urls: string[], ids: string[]) {
  fakeDrive(server);
  const requestId = id === 'm1' ? '33333333-3333-4333-8333-333333333333' : '44444444-4444-4444-8444-444444444444';
  server.appendRow_('receipts', { id: 'rc-' + id, requestId, date: '2026-10-12', vendor: 'ร้าน', paymentMethod: 'cash', receiptFileId: ids.join(','), receiptUrl: urls.join(','),
    itemSubtotalSatang: 10000, receiptDiscountSatang: 0, receiptTaxSatang: 0, receiptTaxMode: 'none', roundingSatang: 0, calculatedTotalSatang: 10000, paymentTotalSatang: 10000,
    differenceSatang: 0, reconciliationStatus: 'matched', createdBy: 'owner@example.com', createdAt: '2026-10-12T10:00:00+07:00', updatedAt: 'urc-' + id, status: 'active', commitState: 'committed' });
  server.appendRow_('transactions', { id, businessId: 'household', type: 'expense', date: '2026-10-12', amount: 100, categoryId: 'hh_food', vendor: 'ร้าน', note: '', paymentMethod: 'cash',
    inputMethod: 'photo', receiptFileId: ids.join(','), receiptUrl: urls.join(','), createdBy: 'owner@example.com', createdAt: '2026-10-12T10:00:00+07:00', updatedAt: 'u' + id,
    status: 'active', requestId, commitState: 'committed', hasLineItems: true, receiptId: 'rc-' + id, paymentTotalSatang: 10000 });
  server.appendRow_('receipt_items', { id: 'ri-' + id, receiptId: 'rc-' + id, transactionId: id, lineNo: 1, name: 'สินค้า', quantity: 1, unitPriceSatang: 10000, baseAmountSatang: 10000,
    discountSatang: 0, taxSatang: 0, taxMode: 'none', businessId: 'household', categoryId: 'hh_food', finalAmountSatang: 10000, allocatedAmountSatang: 10000, source: 'ai', status: 'active',
    createdAt: 'now', updatedAt: 'now', lineKind: 'product', orderDiscountEligible: true, orderDiscountAllocatedSatang: 0, shippingEligible: true });
}

const analysis = (count: number) => ({ ok: true, data: { type: 'expense', date: '2026-10-12', amount: 100, vendor: 'ร้าน', categoryId: 'hh_food', confidence: 0.9, model: 'anthropic:claude-sonnet-5-5',
  receiptSummary: { paymentTotalSatang: 10000, orderDiscountSatang: 0, receiptDiscountSatang: 0, shippingFeeSatang: 0, shippingDiscountSatang: 0, couponScope: 'none', receiptTaxSatang: 0, receiptTaxMode: 'none', receiptTaxScope: 'none', roundingSatang: 0, paymentStatus: 'confirmed' },
  items: [1, 2].map((lineNo) => ({ lineNo, name: 'น้ำ', quantity: 1, unitPriceSatang: 5000, baseAmountSatang: 5000, discountSatang: 0, taxSatang: 0, taxMode: 'none', businessId: 'household', categoryId: 'hh_food', finalAmountSatang: 5000, orderDiscountEligible: true, shippingEligible: true, source: 'ai' })),
  overlapCheck: count > 1 ? { status: 'mismatch', suspectedLineNos: [2], note: '' } : undefined } });

// Stands in for the writer: records the images it was given and returns ids in the same order.
function fakeStorage(server: LiveServer, saved: number[]) {
  // Returns only what the save path reads of the writer's reply.
  (server as unknown as { saveReceiptImages_: (payload: TransactionPayload) => object }).saveReceiptImages_ = (payload) => {
    const images = server.receiptPayloadImages_(payload);
    const files = images.map((image) => { saved.push(image.base64.length); const id = 'new-' + saved.length; return { fileId: id, url: 'https://drive.google.com/file/d/' + id + '/view' }; });
    return { file: { setTrashed() {} }, files, fileId: files.map((f) => f.fileId).join(','), url: files.map((f) => f.url).join(',') };
  };
}

// Real JPEG files drawn in the page, put on the library input the way the iPhone picker does.
async function pick(page: Page, colors: string[]) {
  await page.evaluate(async (colors) => {
    const transfer = new DataTransfer();
    for (const [index, color] of colors.entries()) {
      const canvas = document.createElement('canvas'); canvas.width = 40; canvas.height = 60;
      const context = canvas.getContext('2d'); context!.fillStyle = color; context!.fillRect(0, 0, 40, 60);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
      transfer.items.add(new File([blob as Blob], 'shot' + index + '.jpg', { type: 'image/jpeg' }));
    }
    const input = document.getElementById('receipt-file'); (input! as HTMLInputElement).files = transfer.files; input!.dispatchEvent(new Event('change'));
  }, colors);
}

const analyzeCalls = (calls: ApiCall[]) => calls.filter((call) => call.name === 'analyzeReceipt').map((call) => call.args[0]);

test('picking two images analyzes both in one request, warns about the overlap, caps at three and saves them in order', async () => {
  const saved: number[] = [];
  const { page, browser, server, calls, consoleErrors } = await openApp({
    seed: (s) => fakeStorage(s, saved),
    intercept: (name, args) => name === 'analyzeReceipt' ? analysis((args[0] as AnalyzeReceiptPayload).images ? (args[0] as AnalyzeReceiptPayload).images!.length : 1) : undefined
  });
  try {
    await page.evaluate(() => { crypto.randomUUID = () => '123e4567-e89b-42d3-a456-426614174000'; appState.businessId = 'household'; showManualForm(null); });
    assert.equal(await page.getAttribute('#receipt-file', 'multiple'), '');
    await pick(page, ['#f00', '#0f0']);
    await page.waitForFunction(() => receiptImageState && receiptImageState.analysisStatus === 'done');
    assert.equal(await page.locator('#receipt-previews .receipt-thumb').count(), 2);
    assert.equal(await page.textContent('#receipt-image-count'), '2/3');
    assert.equal(await page.isVisible('#receipt-preview'), false);
    let requests = analyzeCalls(calls);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].images!.length, 2);
    assert.equal(requests[0].base64, undefined);
    assert.equal(await page.isVisible('#receipt-overlap-warning'), true);
    assert.match((await page.textContent('#receipt-overlap-warning'))!, /รายการที่อาจซ้ำกันระหว่างรูป: น้ำ/);
    // The same product on two lines is kept as two items.
    assert.equal(await page.locator('.receipt-item').count(), 2);

    // Two more picked with two already attached: only the first is used, with a notice; the pickers then hide.
    await pick(page, ['#00f', '#ff0']);
    await page.waitForFunction(() => receiptImageState && receiptImageState.images && receiptImageState.images.length === 3 && receiptImageState.analysisStatus === 'done');
    assert.equal(await page.textContent('#receipt-image-count'), '3/3');
    assert.match((await page.textContent('#form-errors'))!, /แนบรูปได้สูงสุด 3 รูป/);
    assert.deepEqual(await Promise.all(['#receipt-select', '#receipt-capture'].map((s) => page.isVisible(s))), [false, false]);
    requests = analyzeCalls(calls);
    assert.equal(requests.length, 2);
    assert.equal(requests[1].images!.length, 3);

    // Removing the second image keeps the order of the others and analyzes again.
    const order = await page.evaluate(() => receiptImageState!.images!.map((image) => image.base64));
    await page.click('#receipt-previews .receipt-thumb:nth-child(2) .receipt-thumb-remove');
    await page.waitForFunction(() => receiptImageState!.images!.length === 2 && receiptImageState!.analysisStatus === 'done');
    assert.deepEqual(await page.evaluate(() => receiptImageState!.images!.map((image) => image.base64)), [order[0], order[2]]);
    assert.equal(await page.isVisible('#receipt-select'), true);

    // The thumbnail opens the viewer at that image.
    await page.click('#receipt-previews .receipt-thumb:nth-child(2) .receipt-thumb-open');
    assert.equal(await page.textContent('#receipt-viewer-count'), '2/2');
    await page.keyboard.press('Escape');
    await page.waitForSelector('#receipt-viewer', { state: 'hidden' });

    await page.click('#form-payment-chips button[data-value="cash"]');
    await page.check('#receipt-confirm-mismatch input').catch(() => {});
    await page.click('#form-save');
    await page.waitForFunction(() => appState.screen === 'saved');
    const create = calls.find((call) => call.name === 'createTransaction')!.args[0];
    assert.deepEqual(create.images!.map((image) => image.base64), [order[0], order[2]]);
    assert.equal(create.image, undefined);
    const receipt = server.readAll_('receipts')[0];
    assert.equal(receipt.receiptFileId, 'new-1,new-2');
    assert.equal(receipt.receiptUrl, 'https://drive.google.com/file/d/new-1/view,https://drive.google.com/file/d/new-2/view');
    assert.equal(server.readAll_('receipt_items').filter((item) => item.status === 'active').length, 2);
    assert.deepEqual(consoleErrors, []);
  } finally {
    await browser.close();
  }
});

test('one image keeps the single preview, the original request shapes and no overlap warning', async () => {
  const saved: number[] = [];
  const { page, browser, calls } = await openApp({ seed: (s) => fakeStorage(s, saved), intercept: (name, args) => name === 'analyzeReceipt' ? analysis(1) : undefined });
  try {
    await page.evaluate(() => { crypto.randomUUID = () => '123e4567-e89b-42d3-a456-426614174000'; appState.businessId = 'household'; showManualForm(null); });
    await pick(page, ['#f00']);
    await page.waitForFunction(() => receiptImageState && receiptImageState.analysisStatus === 'done');
    assert.equal(await page.isVisible('#receipt-preview'), true);
    assert.equal(await page.isVisible('#receipt-previews'), false);
    assert.equal(await page.textContent('#receipt-image-count'), '1/3');
    assert.equal(await page.isVisible('#receipt-overlap-warning'), false);
    const request = analyzeCalls(calls)[0];
    assert.equal(request.images, undefined);
    assert.equal(typeof request.base64, 'string');
    await page.click('#form-payment-chips button[data-value="cash"]');
    await page.click('#form-save');
    await page.waitForFunction(() => appState.screen === 'saved');
    const create = calls.find((call) => call.name === 'createTransaction')!.args[0];
    assert.equal(create.images, undefined);
    assert.equal(create.image!.base64, request.base64);
  } finally {
    await browser.close();
  }
});

test('the list shows a count badge for several images, loads them only in the viewer, and opens one image in the same viewer', async () => {
  const { page, browser } = await openApp({ pageOptions: { viewport: { width: 420, height: 900 }, hasTouch: true }, seed: (server) => {
    seedReceipt(server, 'm1', URLS, ['img-one', 'img-two']);
    seedReceipt(server, 's1', ['https://drive.google.com/file/d/only-one/view'], ['only-one']);
  } });
  try {
    await page.evaluate(() => { (document.getElementById('filter-from')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value = '2026-10-12'; (document.getElementById('filter-to')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value = '2026-10-12'; customListRange = { from: '2026-10-12', to: '2026-10-12' }; appState.businessId = 'ALL'; showScreen('transactions'); });
    await page.waitForSelector('#transaction-list .receipt-action');
    const actions = await page.$$eval('#transaction-list .receipt-action', (nodes) => nodes.map((node) => ({ tag: node.tagName, text: node.textContent, href: node.getAttribute('href') })));
    assert.deepEqual(actions.sort((a, b) => a.text.localeCompare(b.text)), [
      { tag: 'BUTTON', text: 'ดูใบเสร็จ', href: null },
      { tag: 'BUTTON', text: 'ดูใบเสร็จ 📷2', href: null }
    ]);
    assert.equal(await page.locator('#transaction-list img').count(), 0);
    assert.equal(await page.getAttribute('#receipt-viewer-image', 'src'), null);
    await page.click('#transaction-list button.receipt-action:has-text("📷2")');
    assert.equal(await page.isVisible('#receipt-viewer'), true);
    assert.equal(await page.textContent('#receipt-viewer-count'), '1/2');
    await page.waitForFunction((src) => document.getElementById('receipt-viewer-image')!.getAttribute('src') === src, imageSrc('img-one'));
    assert.equal(await page.isVisible('#receipt-viewer-status'), false);
    assert.equal(await page.getAttribute('#receipt-viewer-open', 'href'), URLS[0]);
    assert.equal(await page.isDisabled('#receipt-viewer-prev'), true);
    await page.click('#receipt-viewer-next');
    assert.equal(await page.textContent('#receipt-viewer-count'), '2/2');
    await page.waitForFunction((src) => document.getElementById('receipt-viewer-image')!.getAttribute('src') === src, imageSrc('img-two'));
    // A right swipe goes back to the first image.
    await page.evaluate(() => {
      const viewer = document.getElementById('receipt-viewer');
      const touch = (x: number) => new Touch({ identifier: 1, target: viewer!, clientX: x, clientY: 300 });
      viewer!.dispatchEvent(new TouchEvent('touchstart', { touches: [touch(100)], changedTouches: [touch(100)], bubbles: true }));
      viewer!.dispatchEvent(new TouchEvent('touchend', { touches: [], changedTouches: [touch(300)], bubbles: true }));
    });
    assert.equal(await page.textContent('#receipt-viewer-count'), '1/2');
    await page.click('#receipt-viewer-close');
    await page.waitForSelector('#receipt-viewer', { state: 'hidden' });
    // One image opens the same viewer at 1/1 without arrows, and keeps the Drive link.
    await page.click('#transaction-list button.receipt-action:text-is("ดูใบเสร็จ")');
    assert.equal(await page.textContent('#receipt-viewer-count'), '1/1');
    await page.waitForFunction((src) => document.getElementById('receipt-viewer-image')!.getAttribute('src') === src, imageSrc('only-one'));
    assert.equal(await page.getAttribute('#receipt-viewer-open', 'href'), 'https://drive.google.com/file/d/only-one/view');
    assert.equal(await page.isVisible('#receipt-viewer-open'), true);
    assert.equal(await page.isVisible('#receipt-viewer-prev'), false);
    assert.equal(await page.isVisible('#receipt-viewer-next'), false);
    await page.click('#receipt-viewer-close');
  } finally {
    await browser.close();
  }
});

test('editing a saved two-image receipt shows both, removes one, adds one and sends the kept ids in order', async () => {
  const saved: number[] = [];
  const { page, browser, server, calls } = await openApp({ seed: (s) => { fakeStorage(s, saved); seedReceipt(s, 'm1', URLS, ['img-one', 'img-two']); } });
  try {
    const item = await page.evaluate(async () => ((await apiRequest('listTransactions', [{ from: '2026-10-12', to: '2026-10-12', businessId: 'ALL' }])) as ApiSuccess<TransactionList>).data.items.find((entry: ClientTransaction) => entry.id === 'm1'));
    await page.evaluate((entry) => showTransactionForm(entry!), item);
    await page.waitForFunction(() => receiptImageState && receiptImageState.existingReceiptId);
    await page.waitForFunction(() => [...document.querySelectorAll('#receipt-previews img')].every((node) => node.getAttribute('src')));
    const sources = await page.$$eval('#receipt-previews img', (nodes) => nodes.map((node) => node.getAttribute('src')));
    assert.deepEqual(sources, [imageSrc('img-one'), imageSrc('img-two')]);
    assert.equal(await page.isVisible('#receipt-analyze'), false);
    await page.click('#receipt-previews .receipt-thumb:nth-child(1) .receipt-thumb-remove');
    assert.equal(await page.isVisible('#receipt-preview'), true);
    await pick(page, ['#0ff']);
    await page.waitForFunction(() => receiptImageState!.images!.length === 2);
    assert.equal(analyzeCalls(calls).length, 0);
    await page.click('#form-save');
    await page.waitForFunction(() => appState.screen === 'dashboard');
    const patch = calls.find((call) => call.name === 'updateTransaction')!.args[1];
    assert.deepEqual(patch.receiptImages!.keep, ['img-two']);
    assert.equal(patch.receiptImages!.add.length, 1);
    assert.equal(server.findById_('receipts', 'rc-m1')!.receiptFileId, 'img-two,new-1');
    assert.equal(server.findById_('transactions', 'm1')!.receiptUrl, URLS[1] + ',https://drive.google.com/file/d/new-1/view');
  } finally {
    await browser.close();
  }
});

test('while an image loads or fails the viewer shows only the message on a solid background, never an empty image frame', async () => {
  let release;
  const pending = new Promise((resolve) => { release = resolve; });
  const { page, browser } = await openApp({ seed: (server) => seedReceipt(server, 'm1', URLS, ['img-one', 'img-two']),
    intercept: (name, args, server) => name !== 'getReceiptImage' ? undefined : (args[0] as ReceiptImageParams).index === 0 ? pending.then(() => server.getReceiptImage(args[0] as ReceiptImageParams)) : { ok: false, error: { code: 'RECEIPT_IMAGE_UNAVAILABLE', message: 'x' } } });
  try {
    await page.evaluate(() => openReceiptViewerUrls(['https://drive.google.com/file/d/img-one/view', 'https://drive.google.com/file/d/img-two/view'], 0, 'm1'));
    assert.equal(await page.isVisible('#receipt-viewer-image'), false);
    assert.equal(await page.textContent('#receipt-viewer-status'), 'กำลังโหลดรูป...');
    assert.equal(await page.isVisible('#receipt-viewer-status'), true);
    // A frosted dark-teal overlay: translucent tint plus blur, and the message sits on its own pill.
    const look = await page.$eval('#receipt-viewer', (node) => { const style = getComputedStyle(node); return { background: style.backgroundColor, blur: style.backdropFilter || (style as CSSStyleDeclaration & { webkitBackdropFilter?: string }).webkitBackdropFilter }; });
    assert.equal(look.background, 'rgba(18, 36, 34, 0.78)');
    assert.match(look.blur!, /blur\(20px\)/);
    assert.equal(await page.$eval('#receipt-viewer-status', (node) => getComputedStyle(node).borderRadius), '999px');
    release!();
    await page.waitForFunction(() => !document.getElementById('receipt-viewer-image')!.hidden);
    assert.equal(await page.isVisible('#receipt-viewer-status'), false);
    // The next image fails: the first image does not stay behind and no frame shows, only the message.
    await page.click('#receipt-viewer-next');
    await page.waitForFunction(() => document.getElementById('receipt-viewer-status')!.textContent === 'โหลดรูปไม่ได้ กรุณาเปิดใน Google Drive');
    assert.equal(await page.isVisible('#receipt-viewer-image'), false);
    assert.equal(await page.isVisible('#receipt-viewer-status'), true);
    assert.equal(await page.isVisible('#receipt-viewer-open'), true);
  } finally {
    await browser.close();
  }
});

test('a slow first image that arrives after moving on never replaces the image being shown', async () => {
  let release;
  const pending = new Promise((resolve) => { release = resolve; });
  const { page, browser } = await openApp({ seed: (server) => seedReceipt(server, 'm1', URLS, ['img-one', 'img-two']),
    intercept: (name, args, server) => name === 'getReceiptImage' && (args[0] as ReceiptImageParams).index === 0 ? pending.then(() => server.getReceiptImage(args[0] as ReceiptImageParams)) : undefined });
  try {
    await page.evaluate(() => openReceiptViewerUrls(['https://drive.google.com/file/d/img-one/view', 'https://drive.google.com/file/d/img-two/view'], 0, 'm1'));
    // The second image is preloaded while the first is still on its way.
    await page.waitForFunction(() => receiptViewer.images[1].previewUrl);
    await page.click('#receipt-viewer-next');
    await page.waitForFunction((src) => !document.getElementById('receipt-viewer-image')!.hidden && document.getElementById('receipt-viewer-image')!.getAttribute('src') === src, imageSrc('img-two'));
    release!();
    await page.waitForFunction(() => receiptViewer.images[0].previewUrl);
    await page.waitForTimeout(100);
    assert.equal(await page.textContent('#receipt-viewer-count'), '2/2');
    assert.equal(await page.getAttribute('#receipt-viewer-image', 'src'), imageSrc('img-two'));
  } finally {
    await browser.close();
  }
});

test('the viewer fades out on close, but closes at once when the system asks for reduced motion', async () => {
  const { page, browser } = await openApp({ seed: (server) => seedReceipt(server, 'm1', URLS, ['img-one', 'img-two']) });
  try {
    const open = () => page.evaluate(() => openReceiptViewerUrls(['https://drive.google.com/file/d/img-one/view'], 0, 'm1'));
    await open();
    await page.click('#receipt-viewer-close');
    assert.equal(await page.$eval('#receipt-viewer', (node) => node.classList.contains('closing') && !(node as HTMLElement).hidden), true);
    // While it fades out, arrow keys do not move to another image.
    await page.evaluate(() => openReceiptViewerUrls(['https://drive.google.com/file/d/img-one/view', 'https://drive.google.com/file/d/img-two/view'], 0, 'm1'));
    await page.click('#receipt-viewer-close');
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.textContent('#receipt-viewer-count'), '1/2');
    await page.waitForSelector('#receipt-viewer', { state: 'hidden' });
    // Reopening during the fade shows the viewer again instead of letting the fade hide it.
    await open();
    await page.click('#receipt-viewer-close');
    await open();
    await page.waitForTimeout(300);
    assert.equal(await page.isVisible('#receipt-viewer'), true);
    await page.click('#receipt-viewer-close');
    await page.waitForSelector('#receipt-viewer', { state: 'hidden' });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await open();
    assert.equal(await page.$eval('#receipt-viewer', (node) => getComputedStyle(node).animationName), 'none');
    await page.click('#receipt-viewer-close');
    assert.equal(await page.$eval('#receipt-viewer', (node) => (node as HTMLElement).hidden), true);
  } finally {
    await browser.close();
  }
});

// Picks workshop and one of its categories on a saved one-business receipt, saves, and returns what was written.
// beforeDetail: the business is picked while the receipt's lines are still loading (getTransactionDetail takes seconds on Apps Script).
async function moveSavedReceipt(beforeDetail: boolean) {
  let release!: () => void;
  const loaded = new Promise<void>((resolve) => { release = resolve; });
  const { page, browser, server, calls } = await openApp({ seed: (s) => seedReceipt(s, 'm1', URLS.slice(0, 1), ['img-one']),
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
    const patch = calls.find((call) => call.name === 'updateTransaction')!.args[1];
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

// The three Shopee orders of 2026-12-12: the AI said mismatch (there is no one printed total) while the app's own check matches.
const shopeeAnalysis = (extra: object = {}) => ({ ok: true, data: { type: 'expense', date: '2026-10-12', amount: 2046, vendor: 'sunnyshop / Beta Official Shop / gammashop7', categoryId: 'hh_food', confidence: 0.9, model: 'anthropic:claude-sonnet-5-5',
  receiptSummary: { paymentTotalSatang: 204600, orderDiscountSatang: 103800, receiptDiscountSatang: 103800, shippingFeeSatang: 30600, shippingDiscountSatang: 22000, couponScope: 'all_products', receiptTaxSatang: 0, receiptTaxMode: 'none', receiptTaxScope: 'none', roundingSatang: 0, paymentStatus: 'confirmed' },
  items: [13000, 13000, 13000, 13000, 13000, 13000, 199000, 13900, 8900].map((satang, index) => ({ lineNo: index + 1, name: 'สินค้า ' + (index + 1), quantity: 1, unitPriceSatang: satang, baseAmountSatang: satang, discountSatang: 0, taxSatang: 0, taxMode: 'none', businessId: 'household', categoryId: 'hh_food', finalAmountSatang: satang, orderDiscountEligible: true, shippingEligible: true, source: 'ai' })),
  overlapCheck: { status: 'mismatch', suspectedLineNos: [], note: 'several orders' }, ...extra } });

test('several stores: no red overlap warning when the app\'s own check matches; a partial read is warned about', async () => {
  let reply: object = shopeeAnalysis();
  const { page, browser, consoleErrors } = await openApp({ intercept: (name) => name === 'analyzeReceipt' ? reply : undefined });
  try {
    await page.evaluate(() => { crypto.randomUUID = () => '123e4567-e89b-42d3-a456-426614174000'; appState.businessId = 'household'; showManualForm(null); });
    await pick(page, ['#f00', '#0f0', '#00f']);
    await page.waitForFunction(() => receiptImageState && receiptImageState.analysisStatus === 'done');
    assert.match((await page.textContent('#receipt-reconciliation'))!, /ยอดเงินตรงกับยอดชำระ/);
    assert.equal(await page.isVisible('#receipt-overlap-warning'), false);
    assert.equal(await page.inputValue('#form-vendor'), 'sunnyshop / Beta Official Shop / gammashop7');

    reply = shopeeAnalysis({ partialStores: true });
    await page.click('#receipt-previews .receipt-thumb:nth-child(3) .receipt-thumb-remove');
    await page.waitForFunction(() => receiptImageState!.images!.length === 2 && receiptImageState!.analysisStatus === 'done');
    assert.match((await page.textContent('#receipt-overlap-warning'))!, /อ่านได้เพียงบางร้าน/);
    assert.deepEqual(consoleErrors, []);
  } finally {
    await browser.close();
  }
});

test('several stores: when the app\'s own check does not match, the red overlap warning still shows', async () => {
  const reply = shopeeAnalysis();
  (reply.data.items[0] as { finalAmountSatang: number; baseAmountSatang: number; unitPriceSatang: number }).finalAmountSatang = 26000;
  (reply.data.items[0] as { baseAmountSatang: number }).baseAmountSatang = 26000;
  (reply.data.items[0] as { unitPriceSatang: number }).unitPriceSatang = 26000;
  const { page, browser, consoleErrors } = await openApp({ intercept: (name) => name === 'analyzeReceipt' ? reply : undefined });
  try {
    await page.evaluate(() => { crypto.randomUUID = () => '123e4567-e89b-42d3-a456-426614174000'; appState.businessId = 'household'; showManualForm(null); });
    await pick(page, ['#f00', '#0f0', '#00f']);
    await page.waitForFunction(() => receiptImageState && receiptImageState.analysisStatus === 'done');
    assert.match((await page.textContent('#receipt-reconciliation'))!, /ยอดรวมไม่ตรงกัน/);
    assert.match((await page.textContent('#receipt-overlap-warning'))!, /ยอดรวมของสินค้าจากหลายรูปไม่ตรงกับยอดในใบเสร็จ/);
    assert.deepEqual(consoleErrors, []);
  } finally {
    await browser.close();
  }
});
