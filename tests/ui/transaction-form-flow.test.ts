import assert from 'node:assert/strict';
import test from 'node:test';
import { openApp } from '../helpers/live-page.ts';
import type { LiveServer } from '../helpers/live-page.ts';
import type { Page } from 'playwright';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const SHOTS = process.env.FORM_SHOTS_DIR;

async function openForm(width = 390) {
  const app = await openApp();
  await app.page.setViewportSize({ width, height: 800 });
  await app.page.waitForFunction(() => typeof dashboardDataLoaded !== 'undefined' && dashboardDataLoaded);
  await app.page.evaluate(() => { let n = 0; crypto.randomUUID = (() => '123e4567-e89b-42d3-a456-4266141740' + String(++n).padStart(2, '0')) as typeof crypto.randomUUID; });
  return app;
}

// Replaces only the AI call; every other request still goes to the real Apps Script code.
function mockAnalysis(page: Page, date: string | null) {
  return page.evaluate((receiptDate) => {
    const real = apiRequest;
    window.analysisCalls = [];
    apiRequest = (async function (name: keyof ClientApi, args?: unknown[]) {
      // The test server has no Drive folder; storing the image is covered by receipt-storage.test.js.
      if (name === 'createTransaction' && (args![0] as TransactionPayload).image) { window.savedPayload = args![0] as TransactionPayload; return { ok: true, data: { id: 'tx-1' } }; }
      if (name !== 'analyzeReceipt') return real(name, args as never);
      const businessId = (args![0] as AnalyzeReceiptPayload).businessId;
      window.analysisCalls.push(businessId);
      const categories = bootstrapData!.categories.filter((item) => item.businessId === businessId && item.type === 'expense');
      return { ok: true, data: { type: 'expense', date: receiptDate, amount: 125, vendor: 'ร้าน AI', categoryId: categories[1].id, confidence: 0.9 } };
    // Cast: a test double that implements only what this test calls.
    }) as unknown as typeof apiRequest;
  }, date);
}

const pick = (page: Page) => page.setInputFiles('#receipt-file', { name: 'r.png', mimeType: 'image/png', buffer: PNG });
const aiChip = '#form-category-chips .ai-picked[aria-pressed=true]';
const activeRows = (server: LiveServer) => server.readAll_('transactions').filter((row) => row.status === 'active');

test('fields run top to bottom in the requested order on both widths, and no field grabs focus', async () => {
  for (const width of [390, 1200]) {
    const { page, browser } = await openForm(width);
    try {
      await page.evaluate(() => showManualForm(null));
      const ids = ['form-payment-chips', 'receipt-select', 'form-type-chips', 'form-business-chips', 'form-category-chips', 'form-date', 'form-amount', 'form-vendor', 'form-note'];
      const tops = [];
      for (const id of ids) tops.push((await page.locator('#' + id).boundingBox())!.y);
      if (width === 390) assert.deepEqual(tops, [...tops].sort((a, b) => a - b));
      // At 1200px the receipt and the type chips share a row, side by side.
      else { assert.ok(tops[0] < tops[1]); assert.deepEqual(tops.slice(2), tops.slice(2).sort((a, b) => a - b)); }
      assert.equal(await page.evaluate(() => document.activeElement!.tagName), 'BODY');
      assert.equal(await page.getAttribute('#form-amount', 'inputmode'), 'decimal');
      assert.equal(await page.getAttribute('#form-type-chips [data-value=expense]', 'aria-pressed'), 'true');
      assert.equal(await page.locator('#form-business-chips [aria-pressed=true]').count(), 1);
      const box = await page.locator('.receipt-box').boundingBox();
      const fields = await page.locator('.form-fields').boundingBox();
      if (width === 1200) assert.ok(box!.x + box!.width <= fields!.x, 'receipt sits left of the fields');
      else assert.equal(Math.round(box!.x), Math.round(fields!.x));
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    } finally { await browser.close(); }
  }
});

test('the save bar stays on screen above the bottom navigation while scrolling', async () => {
  for (const width of [320, 390, 600, 899, 900, 1200]) {
    const { page, browser } = await openForm(width);
    try {
      await page.evaluate(() => showManualForm(null));
      for (const y of [0, 300, 100000]) {
        await page.evaluate((top) => window.scrollTo(0, top), y);
        const save = await page.locator('#form-save').boundingBox();
        const nav = await page.locator('.bottom-nav').boundingBox();
        assert.ok(save!.y >= 0 && save!.y + save!.height <= nav!.y, `width ${width} scroll ${y}: save ${save!.y + save!.height} nav ${nav!.y}`);
      }
    } finally { await browser.close(); }
  }
});

test('receipt, payment, save is enough with the defaults; the AI category and date are shown and changeable', async () => {
  const { page, browser } = await openForm();
  try {
    await mockAnalysis(page, '2026-10-10');
    await page.evaluate(() => showManualForm(null));
    await pick(page);
    await page.waitForSelector(aiChip);
    assert.equal(await page.textContent('#form-date-source'), 'จากใบเสร็จ');
    assert.equal(await page.inputValue('#form-date'), '2026-10-10');
    if (SHOTS) await page.screenshot({ path: SHOTS + '/mobile-analyzed.png', fullPage: true });
    await page.click('#form-payment-chips [data-value=cash]');
    await page.click('#form-save');
    await page.waitForSelector('#saved-add-another', { state: 'visible' });
    const sent = await page.evaluate(() => ({ ...window.savedPayload, image: Boolean(window.savedPayload.image) }));
    assert.deepEqual([sent.paymentMethod, sent.date, sent.amount, sent.type, sent.image], ['cash', '2026-10-10', 125, 'expense', true]);

    await page.click('#saved-add-another');
    await pick(page);
    await page.waitForSelector(aiChip);
    const other = page.locator('#form-category-chips button:not(.ai-picked)').first();
    const otherValue = await other.getAttribute('data-value');
    await other.click();
    assert.equal(await page.inputValue('#form-category'), otherValue);
    assert.equal(await page.getAttribute(`#form-category-chips [data-value=${otherValue}]`, 'aria-pressed'), 'true');
    await page.click('#receipt-remove');
    assert.equal(await page.locator('#form-category-chips .ai-picked').count(), 0);
  } finally { await browser.close(); }
});

test('a receipt without a readable date gets today, and the date chips set the date', async () => {
  const { page, browser } = await openForm();
  try {
    await mockAnalysis(page, null);
    await page.evaluate(() => showManualForm(null));
    await pick(page);
    await page.waitForSelector(aiChip);
    assert.equal(await page.inputValue('#form-date'), '2026-10-13');
    assert.equal(await page.textContent('#form-date-source'), 'วันนี้');
    await page.click('#form-date-yesterday');
    assert.equal(await page.inputValue('#form-date'), '2026-10-12');
    assert.equal(await page.getAttribute('#form-date-yesterday', 'aria-pressed'), 'true');
    assert.equal(await page.isVisible('#form-date-source'), false);
    await page.click('#form-date-today');
    assert.equal(await page.inputValue('#form-date'), '2026-10-13');
  } finally { await browser.close(); }
});

test('choosing another account after the photo analyses again for it, but never over typed values', async () => {
  const { page, browser } = await openForm();
  try {
    await mockAnalysis(page, '2026-10-10');
    await page.evaluate(() => showManualForm(null));
    const first = await page.inputValue('#form-business');
    await pick(page);
    await page.waitForSelector(aiChip);
    const second = await page.locator(`#form-business-chips button:not([data-value=${first}])`).first().getAttribute('data-value');
    await page.click(`#form-business-chips [data-value=${second}]`);
    await page.waitForFunction(() => window.analysisCalls.length === 2 && document.querySelector('#form-category-chips .ai-picked'));
    assert.deepEqual(await page.evaluate(() => window.analysisCalls), [first, second]);
    const category = await page.inputValue('#form-category');
    assert.equal(await page.evaluate((id) => bootstrapData!.categories.find((item) => item.id === id)!.businessId, category), second);

    await page.fill('#form-amount', '999');
    await page.click(`#form-business-chips [data-value=${first}]`);
    assert.equal(await page.evaluate(() => window.analysisCalls.length), 2);
    assert.equal(await page.inputValue('#form-amount'), '999');
  } finally { await browser.close(); }
});

test('re-tapping the chosen account or having chosen a type does not analyse again, and analysis locks only the discarding fields', async () => {
  const { page, browser } = await openForm();
  try {
    await mockAnalysis(page, null);
    await page.evaluate(() => {
      const mocked = apiRequest;
      apiRequest = async (name, args) => { if (name === 'analyzeReceipt') await new Promise((resolve) => { window.releaseAnalysis = resolve; }); return mocked(name, args); };
      showManualForm(null);
    });
    await page.click('#form-date-yesterday');
    await pick(page);
    await page.waitForFunction(() => window.releaseAnalysis);
    assert.equal(await page.isDisabled('#form-date'), true);
    assert.equal(await page.isDisabled('#form-type-chips [data-value=income]'), true);
    assert.equal(await page.isDisabled('#form-category-chips button >> nth=0'), true);
    await page.click('#form-payment-chips [data-value=cash]');
    await page.evaluate(() => window.releaseAnalysis());
    await page.waitForSelector(aiChip);
    assert.equal(await page.isDisabled('#form-date'), false);
    assert.equal(await page.inputValue('#form-date'), '2026-10-12');
    assert.equal(await page.inputValue('#form-payment'), 'cash');
    await page.click('#form-business-chips [aria-pressed=true]');
    assert.equal(await page.evaluate(() => window.analysisCalls.length), 1);
    await page.click('#form-type-chips [data-value=income]');
    await page.locator('#form-business-chips [aria-pressed=false]').first().click();
    assert.equal(await page.evaluate(() => window.analysisCalls.length), 1);
    assert.equal(await page.inputValue('#form-type'), 'income');
  } finally { await browser.close(); }
});

test('a manual entry saves without a receipt and the type chips switch the category choices', async () => {
  const { page, browser, server } = await openForm(1200);
  try {
    await page.evaluate(() => showManualForm(null));
    if (SHOTS) await page.screenshot({ path: SHOTS + '/desktop-new.png', fullPage: true });
    const expense = await page.locator('#form-category-chips').textContent();
    await page.click('#form-type-chips [data-value=income]');
    assert.notEqual(await page.locator('#form-category-chips').textContent(), expense);
    await page.click('#form-type-chips [data-value=expense]');
    await page.click('#form-save');
    assert.match((await page.textContent('#form-errors'))!, /./);
    assert.equal(await page.evaluate(() => document.activeElement!.classList.contains('choice-chip') || document.activeElement!.id === 'form-amount'), true);
    await page.fill('#form-amount', '77');
    await page.fill('#form-vendor', 'manual-entry');
    await page.locator('#form-category-chips button').first().click();
    await page.click('#form-payment-chips [data-value=cash]');
    await page.click('#form-save');
    await page.waitForSelector('#saved-add-another', { state: 'visible' });
    assert.equal(activeRows(server).find((row) => row.vendor === 'manual-entry')!.amount, 77);
  } finally { await browser.close(); }
});

test('edit mode shows the saved values as selected chips and saves a change', async () => {
  const { page, browser, server } = await openForm();
  try {
    const item = await page.evaluate(async () => {
      const category = bootstrapData!.categories.find((entry) => entry.businessId === bootstrapData!.businesses[0].id && entry.type === 'expense');
      await apiRequest('createTransaction', [{ requestId: '123e4567-e89b-42d3-a456-426614174111', businessId: category!.businessId, type: 'expense', date: '2026-10-05', amount: 50, categoryId: category!.id, vendor: 'edit-me', note: '', paymentMethod: 'transfer', inputMethod: 'manual' }]);
      const listed = await apiRequest('listTransactions', [{ from: '2026-10-05', to: '2026-10-05', businessId: 'ALL' }]);
      const found = (listed as ApiSuccess<TransactionList>).data.items.find((row: ClientTransaction) => row.vendor === 'edit-me');
      showManualForm(found!);
      return found;
    });
    assert.equal(await page.getAttribute('#form-payment-chips [data-value=transfer]', 'aria-pressed'), 'true');
    assert.equal(await page.getAttribute(`#form-category-chips [data-value=${item!.categoryId}]`, 'aria-pressed'), 'true');
    assert.equal(await page.getAttribute(`#form-business-chips [data-value=${item!.businessId}]`, 'aria-pressed'), 'true');
    assert.equal(await page.inputValue('#form-date'), '2026-10-05');
    if (SHOTS) await page.screenshot({ path: SHOTS + '/mobile-edit.png', fullPage: true });
    await page.click('#form-payment-chips [data-value=cash]');
    await page.click('#form-save');
    await page.waitForFunction(() => appState.screen === 'dashboard');
    assert.equal(activeRows(server).find((row) => row.vendor === 'edit-me')!.paymentMethod, 'cash');
  } finally { await browser.close(); }
});
