import assert from 'node:assert/strict';
import test from 'node:test';
import { openApp } from '../helpers/live-page.ts';
import type { LiveServer } from '../helpers/live-page.ts';
import type { Page } from 'playwright';

const SHOTS = process.env.FORM_SHOTS_DIR;
const invalid = (page: Page) => page.getAttribute('#form-payment-chips', 'aria-invalid');
const activeRows = (server: LiveServer) => server.readAll_('transactions').filter((row) => row.status === 'active');

async function openForm(width: number) {
  const app = await openApp();
  await app.page.setViewportSize({ width, height: 800 });
  await app.page.waitForFunction(() => dashboardDataLoaded);
  await app.page.evaluate(() => { let n = 0; crypto.randomUUID = (() => '123e4567-e89b-42d3-a456-4266141740' + String(++n).padStart(2, '0')) as typeof crypto.randomUUID; showManualForm(null); });
  return app;
}

async function fillRequired(page: Page, vendor: string) {
  await page.fill('#form-amount', '55');
  await page.fill('#form-vendor', vendor);
  await page.locator('#form-category-chips button').first().click();
}

for (const width of [390, 1200]) {
  test(`new entry at ${width}px stops without a payment method, then saves with one and no receipt`, async () => {
    const { page, browser, server, calls } = await openForm(width);
    try {
      assert.equal(await page.locator('#form-payment-chips [aria-pressed=true]').count(), 0);
      assert.deepEqual(await page.locator('#form-payment-chips button').allTextContents(), ['เงินสด', 'โอน', 'บัตร', 'อื่นๆ']);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/new-${width}.png`, fullPage: true });
      await fillRequired(page, 'needs-payment');
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await page.click('#form-save');
      assert.equal(await invalid(page), 'true');
      assert.match((await page.textContent('#form-errors'))!, /กรุณาเลือกวิธีชำระเงิน/);
      assert.match((await page.textContent('#form-save-error'))!, /กรุณาเลือกวิธีชำระเงิน/);
      assert.equal(calls.some((call) => call.name === 'createTransaction'), false);
      const box = await page.locator('#form-payment-chips').boundingBox();
      assert.ok(box!.y >= 0 && box!.y + box!.height <= 800, 'the payment field is scrolled into view');
      assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('form-payment-chips')!).borderTopColor), await page.evaluate(() => getComputedStyle(document.querySelector('.form-errors')!).color));
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/missing-${width}.png` });
      await page.click('#form-payment-chips [data-value=transfer]');
      assert.equal(await invalid(page), null);
      await page.click('#form-save');
      await page.waitForSelector('#saved-add-another', { state: 'visible' });
      assert.equal(activeRows(server).find((row) => row.vendor === 'needs-payment')!.paymentMethod, 'transfer');
    } finally { await browser.close(); }
  });
}

test('a new form after a failed save starts without the highlight', async () => {
  const { page, browser } = await openForm(390);
  try {
    await page.click('#form-save');
    assert.equal(await invalid(page), 'true');
    await page.evaluate(() => showManualForm(null));
    assert.equal(await invalid(page), null);
  } finally { await browser.close(); }
});

test('editing an old entry with no payment method saves it unchanged', async () => {
  const { page, browser, server } = await openForm(390);
  try {
    await page.evaluate(async () => {
      await apiRequest('createTransaction', [{ requestId: '123e4567-e89b-42d3-a456-426614174222', businessId: 'household', type: 'expense', date: '2026-10-05', amount: 40, categoryId: 'hh_food', vendor: 'old-entry', note: '', paymentMethod: '', inputMethod: 'manual' }]);
      const list = await apiRequest('listTransactions', [{ businessId: 'ALL', from: '2026-10-05', to: '2026-10-05', type: '', categoryId: '', limit: 50, offset: 0 }]);
      showManualForm((list as ApiSuccess<TransactionList>).data.items.find((item: ClientTransaction) => item.vendor === 'old-entry')!);
    });
    assert.equal(await page.locator('#form-payment-chips [aria-pressed=true]').count(), 0);
    await page.fill('#form-vendor', 'edited-old');
    await page.click('#form-save');
    await page.waitForFunction(() => appState.screen === 'dashboard');
    const row = activeRows(server).find((item) => item.vendor === 'edited-old');
    assert.equal(row!.paymentMethod, '');
  } finally { await browser.close(); }
});

test('PC layout: payment spans both columns above the receipt and the other fields', async () => {
  const { page, browser } = await openForm(1200);
  try {
    const payment = await page.locator('.form-payment-block').boundingBox();
    const receipt = await page.locator('.receipt-box').boundingBox();
    const fields = await page.locator('.form-fields').boundingBox();
    assert.equal(Math.round(payment!.x), Math.round(receipt!.x));
    assert.equal(Math.round(payment!.x + payment!.width), Math.round(fields!.x + fields!.width));
    assert.ok(payment!.y + payment!.height <= receipt!.y && payment!.y + payment!.height <= fields!.y);
    assert.ok(receipt!.x + receipt!.width <= fields!.x);
  } finally { await browser.close(); }
});

test('card installment fields still follow the payment choice', async () => {
  const { page, browser } = await openForm(390);
  try {
    assert.equal(await page.locator('#form-installment-field').isVisible(), false);
    await page.click('#form-payment-chips [data-value=card]');
    assert.equal(await page.locator('#form-installment-field').isVisible(), true);
  } finally { await browser.close(); }
});

test('a new form opened after editing a card entry starts with no payment method', async () => {
  const { page, browser } = await openForm(390);
  try {
    // Cast: a partial fixture with only the fields this test reads.
    await page.evaluate(() => { showManualForm(({ id: 'x', type: 'expense', businessId: 'household', date: '2026-10-05', amount: 1, vendor: '', note: '', paymentMethod: 'card', categoryId: 'hh_food' } as unknown as Parameters<typeof showManualForm>[0])); });
    assert.equal(await page.inputValue('#form-payment'), 'card');
    await page.evaluate(() => showManualForm(null));
    assert.equal(await page.inputValue('#form-payment'), '');
    assert.equal(await page.locator('#form-payment-chips [aria-pressed=true]').count(), 0);
  } finally { await browser.close(); }
});
