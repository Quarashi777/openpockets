import assert from 'node:assert/strict';
import test from 'node:test';
import { openApp } from '../helpers/live-page.ts';
import type { LiveServer } from '../helpers/live-page.ts';
import type { Page } from 'playwright';

const SHOTS = process.env.SUMMARY_SHOTS_DIR;

function seed(server: LiveServer) {
  const add = (id: string, businessId: string, type: TransactionType, amount: number, categoryId: string, paymentMethod: PaymentMethod | '') => server.appendRow_('transactions', { id, businessId, type, date: '2026-10-20', amount, categoryId, vendor: id, note: '', paymentMethod, inputMethod: 'manual', createdBy: 'owner@example.com', createdAt: '2026-10-20T10:00:00+07:00', updatedAt: 'u', status: 'active', requestId: 'r' + id });
  add('p1', 'household', 'expense', 1234567.5, 'hh_food', 'cash');
  add('p2', 'workshop', 'expense', 300, 'ws_materials', 'card');
  add('p3', 'household', 'income', 700, 'hh_salary', 'transfer');
}

async function openSummary(width: number) {
  const app = await openApp({ seed });
  await app.page.setViewportSize({ width, height: 800 });
  await app.page.waitForFunction(() => dashboardDataLoaded);
  await app.page.locator('#bottom-nav [data-screen=profit]').click();
  await app.page.waitForFunction(() => appState.profitData);
  return app;
}

const text = (page: Page, selector: string) => page.locator(selector).allTextContents();
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
const money = (value: string) => Number(value.replace(/[^0-9.-]/g, '').replace(/(?!^)-/g, ''));

for (const width of [320, 390, 430, 1200]) {
  test(`three views switch without loading or overflowing at ${width}px`, async () => {
    const { page, browser, calls, consoleErrors } = await openSummary(width);
    try {
      assert.equal(await page.locator('#bottom-nav [data-screen=profit]').textContent(), 'สรุป');
      assert.equal(await page.getAttribute('#profit-view-summary', 'aria-selected'), 'true');
      const loads = calls.filter((call) => call.name === 'getProfitLoss').length;
      for (const view of ['summary', 'businesses', 'payments']) {
        await page.click('#profit-view-' + view);
        assert.equal(await page.getAttribute('#profit-view-' + view, 'aria-selected'), 'true');
        assert.equal(await overflow(page), false, view);
        const fits = await page.$$eval('#profit-view-toggle button', (buttons) => buttons.map((b) => b.scrollWidth <= b.clientWidth && b.getBoundingClientRect().height < 2 * parseFloat(getComputedStyle(b).lineHeight) + 8));
        assert.deepEqual(fits, [true, true, true], view);
        if (SHOTS) await page.screenshot({ path: `${SHOTS}/${view}-${width}.png`, fullPage: true });
      }
      assert.equal(calls.filter((call) => call.name === 'getProfitLoss').length, loads);
      assert.deepEqual(consoleErrors, []);
    } finally { await browser.close(); }
  });
}

test('rows on screen add up to the รวม totals, with blank payment under ไม่ระบุ', async () => {
  const { page, browser } = await openSummary(390);
  try {
    const totals = (await text(page, '.profit-totals-strip strong')).map(money);
    await page.click('#profit-view-businesses');
    const businessCards = await page.locator('.profit-business-card .profit-business-summary').evaluateAll((list) => list.map((node) => Array.from(node.querySelectorAll('strong')).map((item) => item.textContent)));
    await page.click('#profit-view-payments');
    const paymentCards = await page.locator('.profit-payment-card .profit-business-summary').evaluateAll((list) => list.map((node) => Array.from(node.querySelectorAll('strong')).map((item) => item.textContent)));
    for (const cards of [businessCards, paymentCards]) {
      [0, 1, 2].forEach((index) => {
        const sum = cards.reduce((total, card) => total + money(card[index]), 0);
        assert.ok(Math.abs(sum - totals[index]) < 0.005, `${index}: ${sum} vs ${totals[index]}`);
      });
    }
    const names = await text(page, '.profit-payment-card h2');
    assert.deepEqual(names, ['เงินสด', 'โอน', 'บัตร', 'ไม่ระบุ']);
    assert.match((await page.locator('[data-payment-method=card] .profit-payment-detail').textContent())!, /^1 รายการ · สัดส่วนรายจ่าย 0%$/);
    assert.match((await page.locator('[data-payment-method=""] .profit-payment-detail').textContent())!, /^6 รายการ/);
  } finally { await browser.close(); }
});

test('the selected view stays while the month and the business change, and an empty month says so', async () => {
  const { page, browser } = await openSummary(390);
  try {
    await page.click('#profit-view-payments');
    await page.locator('#business-tabs button', { hasText: 'ครัวเรือน' }).click();
    await page.waitForFunction(() => appState.profitData!.columns.length === 1);
    assert.equal(await page.getAttribute('#profit-view-payments', 'aria-selected'), 'true');
    await page.click('#profit-view-businesses');
    assert.equal(await page.locator('.profit-business-card').count(), 1);
    await page.click('#profit-view-payments');
    for (let step = 0; step < 2; step += 1) {
      const before = await page.textContent('#profit-month-label');
      await page.click('#profit-next');
      await page.waitForFunction((label) => document.getElementById('profit-month-label')!.textContent !== label, before);
    }
    assert.equal(await page.locator('.profit-payment-card').count(), 0);
    assert.equal(await page.textContent('.profit-business-empty'), 'ยังไม่มีข้อมูลในช่วงนี้');
  } finally { await browser.close(); }
});
