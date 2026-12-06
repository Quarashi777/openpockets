import assert from 'node:assert/strict';
import test from 'node:test';
import { openApp } from '../helpers/live-page.ts';
import type { Page } from 'playwright';

const idle = (page: Page) => page.waitForFunction(() => { const el = document.getElementById('status'); return el!.hidden || !/กำลังโหลด/.test(el!.textContent); }, null, { timeout: 5000 });

test('the installment fields appear only for card expenses, save every month and reset to none for the next entry', async () => {
  const { page, browser, server } = await openApp();
  try {
    await idle(page);
    await page.waitForFunction(() => typeof dashboardDataLoaded !== 'undefined' && dashboardDataLoaded);
    await page.evaluate(() => { crypto.randomUUID = () => '123e4567-e89b-42d3-a456-426614174000'; showManualForm(null); });
    assert.equal(await page.isVisible('#form-installment'), false);
    await page.click('#form-payment-chips [data-value=card]');
    assert.equal(await page.isVisible('#form-installment'), true);
    assert.equal(await page.inputValue('#form-installment'), 'no');
    assert.equal(await page.isVisible('#form-installment-months'), false);
    await page.selectOption('#form-installment', 'yes');
    await page.fill('#form-installment-months', '');
    await page.type('#form-installment-months', 'a3b');
    assert.equal(await page.inputValue('#form-installment-months'), '3');
    await page.click('#form-type-chips [data-value=income]');
    assert.equal(await page.isVisible('#form-installment'), false);
    await page.click('#form-type-chips [data-value=expense]');
    await page.fill('#form-amount', '3000');
    await page.locator('#form-category-chips button').first().click();
    await page.click('#form-save');
    await page.waitForSelector('#saved-add-another', { state: 'visible' });
    const rows = server.readAll_('transactions').filter((row) => row.status === 'active' && /ผ่อนจ่าย/.test(row.note));
    assert.deepEqual(rows.map((row) => [row.date, row.amount, row.note]), [
      ['2026-10-13', 1000, '01/03 ผ่อนจ่าย3เดือน 1,000/3,000'],
      ['2026-11-13', 1000, '02/03 ผ่อนจ่าย3เดือน 2,000/3,000'],
      ['2026-12-13', 1000, '03/03 ผ่อนจ่าย3เดือน 3,000/3,000']
    ]);
    await page.click('#saved-add-another');
    await page.click('#form-payment-chips [data-value=card]');
    assert.equal(await page.inputValue('#form-installment'), 'no');
    assert.equal(await page.isVisible('#form-installment-months'), false);
    const item = await page.evaluate(async () => ((await apiRequest('listTransactions', [{ from: '2026-11-01', to: '2026-11-30', businessId: 'ALL' }])) as ApiSuccess<TransactionList>).data.items[0]);
    assert.equal(item.installmentMonths, 3);
    await page.evaluate((entry) => showManualForm(entry), item);
    assert.equal(await page.inputValue('#form-payment'), 'card');
    assert.equal(await page.isVisible('#form-installment'), false);
    assert.equal(await page.isVisible('#receipt-select'), false);
    assert.equal(await page.isVisible('#receipt-capture'), false);
    const first = await page.evaluate(async () => ((await apiRequest('listTransactions', [{ from: '2026-10-13', to: '2026-10-13', businessId: 'ALL' }])) as ApiSuccess<TransactionList>).data.items.find((entry: ClientTransaction) => entry.installmentMonths === 3));
    await page.evaluate((entry) => showManualForm(entry!), first);
    assert.equal(await page.isVisible('#form-installment'), false);
    assert.equal(await page.isVisible('#receipt-select'), false);
  } finally {
    await browser.close();
  }
});
