import assert from 'node:assert/strict';
import test from 'node:test';
import { openApp } from '../helpers/live-page.ts';
import type { ApiCall } from '../helpers/live-page.ts';
import type { Page } from 'playwright';

// The fixed clock is 2026-10-13, so the app opens on October 2026.
const LABELS: Record<string, Record<string, string>> = {
  day: { '2026-09': 'กันยายน 2026', '2026-10': 'ตุลาคม 2026', '2026-11': 'พฤศจิกายน 2026' },
  week: {
    '2026-09': 'เดือนอ้างอิง: กันยายน 2026 · ช่วงรวม: 2026-08-31 – 2026-10-04',
    '2026-10': 'เดือนอ้างอิง: ตุลาคม 2026 · ช่วงรวม: 2026-09-28 – 2026-11-01',
    '2026-11': 'เดือนอ้างอิง: พฤศจิกายน 2026 · ช่วงรวม: 2026-10-26 – 2026-12-06'
  },
  month: { '2025': '2025', '2026': '2026', '2027': '2027' }
};
const BOUNDS: Record<string, Record<string, string[]>> = {
  day: { '2026-09': ['2026-09-01', '2026-09-30'], '2026-10': ['2026-10-01', '2026-10-31'], '2026-11': ['2026-11-01', '2026-11-30'] },
  week: { '2026-09': ['2026-08-31', '2026-10-04'], '2026-10': ['2026-09-28', '2026-11-01'], '2026-11': ['2026-10-26', '2026-12-06'] },
  month: { '2025': ['2025-01-01', '2025-12-31'], '2026': ['2026-01-01', '2026-12-31'], '2027': ['2027-01-01', '2027-12-31'] }
};
const PREV: Record<string, string> = { day: '2026-09', week: '2026-09', month: '2025' };
const NOW: Record<string, string> = { day: '2026-10', week: '2026-10', month: '2026' };

const label = (page: Page) => page.evaluate(() => document.getElementById('period-label')!.textContent);
const filters = (page: Page) => page.evaluate(() => [(document.getElementById('filter-from')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value, (document.getElementById('filter-to')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value]);
const idle = (page: Page) => page.waitForFunction(() => { const el = document.getElementById('status'); return el!.hidden || !/กำลังโหลด/.test(el!.textContent); }, null, { timeout: 15000 });
const lastDashboardAnchor = (calls: ApiCall[]) => calls.filter((call) => call.name === 'getDashboard').slice(-1)[0].args[0].anchorDate;
// The label changes at once; the home request follows after the scheduler's short delay.
async function dashboardRequested(page: Page, calls: ApiCall[], prefix: string) {
  for (let i = 0; i < 100 && !lastDashboardAnchor(calls).startsWith(prefix); i += 1) await page.waitForTimeout(50);
  return lastDashboardAnchor(calls).startsWith(prefix);
}

async function go(page: Page, screen: string) {
  await page.evaluate((name) => showScreen(name), screen);
  await idle(page);
}

async function chooseRange(page: Page, range: string) {
  await page.click(`#range-tabs [data-range=${range}]`);
  await idle(page);
}

for (const range of ['day', 'week', 'month']) {
  test(`${range}: moving the period on the transactions screen keeps the label, the list dates and home in step`, async () => {
    const { page, browser, calls } = await openApp();
    try {
      await chooseRange(page, range);
      await go(page, 'transactions');
      assert.equal(await label(page), LABELS[range][NOW[range]]);
      assert.deepEqual(await filters(page), BOUNDS[range][NOW[range]]);

      await page.click('#period-prev');
      await idle(page);
      assert.equal(await label(page), LABELS[range][PREV[range]], 'label after ‹ on the list');
      assert.deepEqual(await filters(page), BOUNDS[range][PREV[range]]);

      await go(page, 'dashboard');
      await page.waitForFunction((expected) => document.getElementById('period-label')!.textContent === expected, LABELS[range][PREV[range]], { timeout: 5000 });
      assert.ok(await dashboardRequested(page, calls, PREV[range]), 'home reloads the moved period');

      // One step forward from home returns to the starting period instead of skipping one.
      await page.click('#period-next');
      await page.waitForFunction((expected) => document.getElementById('period-label')!.textContent === expected, LABELS[range][NOW[range]], { timeout: 5000 });
      assert.ok(await dashboardRequested(page, calls, NOW[range]), 'one step forward, not two');

      await go(page, 'transactions');
      assert.equal(await label(page), LABELS[range][NOW[range]]);
      assert.deepEqual(await filters(page), BOUNDS[range][NOW[range]]);
    } finally { await browser.close(); }
  });

  test(`${range}: moving the period on home moves the list dates once`, async () => {
    const { page, browser } = await openApp();
    try {
      await chooseRange(page, range);
      await page.click('#period-prev');
      await page.waitForFunction((expected) => document.getElementById('period-label')!.textContent === expected, LABELS[range][PREV[range]], { timeout: 5000 });
      await go(page, 'transactions');
      assert.equal(await label(page), LABELS[range][PREV[range]]);
      assert.deepEqual(await filters(page), BOUNDS[range][PREV[range]]);
    } finally { await browser.close(); }
  });
}

test('on first open the list ends on the last day of the period, not today', async () => {
  const { page, browser } = await openApp();
  try {
    await go(page, 'transactions');
    assert.deepEqual(await filters(page), ['2026-10-01', '2026-10-31']);
  } finally { await browser.close(); }
});

test('hand-typed dates show a custom range label until ‹ or › returns to the period, and home shows its own period', async () => {
  const { page, browser, calls } = await openApp();
  try {
    await go(page, 'transactions');
    await page.fill('#filter-from', '2026-09-15');
    await page.fill('#filter-to', '2026-10-14');
    await page.click('#apply-filters');
    await idle(page);
    assert.equal(await label(page), 'ช่วงที่กำหนดเอง: 15/09/2026 – 14/10/2026');
    const listCall = calls.filter((call) => call.name === 'listTransactions').slice(-1)[0].args[0];
    assert.deepEqual([listCall.from, listCall.to], ['2026-09-15', '2026-10-14']);

    await go(page, 'dashboard');
    assert.equal(await label(page), 'ตุลาคม 2026');
    await go(page, 'transactions');
    assert.equal(await label(page), 'ช่วงที่กำหนดเอง: 15/09/2026 – 14/10/2026');
    assert.deepEqual(await filters(page), ['2026-09-15', '2026-10-14']);

    await page.click('#period-prev');
    await idle(page);
    assert.equal(await label(page), 'กันยายน 2026');
    assert.deepEqual(await filters(page), ['2026-09-01', '2026-09-30']);
  } finally { await browser.close(); }
});

test('reported case: ‹ on the transactions screen moves the label too, and home then shows the same month', async () => {
  const { page, browser } = await openApp();
  try {
    await go(page, 'transactions');
    await page.click('#period-prev');
    await idle(page);
    assert.deepEqual(await filters(page), ['2026-09-01', '2026-09-30']);
    assert.equal(await label(page), 'กันยายน 2026');
    await go(page, 'dashboard');
    await page.waitForFunction(() => document.getElementById('period-label')!.textContent === 'กันยายน 2026' && document.getElementById('status')!.hidden, null, { timeout: 5000 });
  } finally { await browser.close(); }
});
