import assert from 'node:assert/strict';
import test from 'node:test';
import { openApp } from '../helpers/live-page.ts';
import type { OpenAppOptions } from '../helpers/live-page.ts';
import type { Page } from 'playwright';

const statusText = (page: Page) => page.evaluate(() => { const el = document.getElementById('status'); return el!.hidden ? '' : el!.textContent; });
const rowCount = (page: Page) => page.locator('#transaction-list .transaction-entry').count();
const filterRange = (page: Page) => page.evaluate(() => [(document.getElementById('filter-from')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value, (document.getElementById('filter-to')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value]);

async function openTransactions(options?: OpenAppOptions) {
  const app = await openApp(options);
  try {
    await app.page.click('#bottom-nav button[data-screen=transactions]');
    await app.page.waitForFunction(() => document.getElementById('status')!.hidden && document.querySelectorAll('#transaction-list .transaction-entry').length > 0);
  } catch (error) {
    await app.browser.close();
    throw error;
  }
  return app;
}

async function settled(page: Page) {
  await page.waitForFunction(() => { const el = document.getElementById('status'); return el!.hidden || !/กำลังโหลด/.test(el!.textContent); }, null, { timeout: 5000 });
}

test('business tabs on the transactions screen list only that business', async () => {
  const { page, browser } = await openTransactions();
  try {
    const expected = { 'ครัวเรือน': 2, 'งานฝีมือ': 2, 'ร้านค้า': 1, 'สตูดิโอ': 1, 'ทั้งหมด': 6 };
    for (const [name, count] of Object.entries(expected)) {
      await page.click(`#business-tabs button:has-text("${name}")`);
      await page.waitForFunction((n) => document.getElementById('status')!.hidden && document.querySelectorAll('#transaction-list .transaction-entry').length === n, count, { timeout: 5000 });
    }
  } finally { await browser.close(); }
});

test('period buttons on the transactions screen reload the list for that period instead of staying in loading', async () => {
  const { page, browser } = await openTransactions();
  try {
    await page.click('#range-tabs [data-range=month]');
    await page.waitForFunction(() => document.getElementById('status')!.hidden && document.querySelectorAll('#transaction-list .transaction-entry').length === 7, null, { timeout: 5000 });
    assert.deepEqual(await filterRange(page), ['2026-01-01', '2026-12-31']);

    await page.click('#range-tabs [data-range=day]');
    await page.waitForFunction(() => document.getElementById('status')!.hidden && document.querySelectorAll('#transaction-list .transaction-entry').length === 6, null, { timeout: 5000 });
    assert.deepEqual(await filterRange(page), ['2026-10-01', '2026-10-31']);

    await page.click('#period-prev');
    await settled(page);
    assert.deepEqual(await filterRange(page), ['2026-09-01', '2026-09-30']);
    assert.equal(await rowCount(page), 0);
    assert.doesNotMatch(await statusText(page), /กำลังโหลด/);
  } finally { await browser.close(); }
});

test('a render exception shows a Thai error with a retry button, logs the details, and retry recovers', async () => {
  let broken = false;
  const { page, browser, consoleErrors } = await openTransactions({
    intercept: (name) => (broken && name === 'listTransactions' ? { ok: true, data: { items: null, total: 0, summary: null } } : undefined)
  });
  try {
    broken = true;
    await page.click('#apply-filters');
    await page.waitForFunction(() => document.querySelector('#status button'), null, { timeout: 5000 });
    const text = await statusText(page);
    assert.match(text, /ไม่สามารถโหลดรายการได้/);
    assert.doesNotMatch(text, /กำลังโหลด/);
    assert.ok(consoleErrors.some((line) => /loadTransactions/.test(line)), 'error details must reach console.error');
    broken = false;
    await page.click('#status button');
    await page.waitForFunction(() => document.getElementById('status')!.hidden && document.querySelectorAll('#transaction-list .transaction-entry').length === 6, null, { timeout: 5000 });
  } finally { await browser.close(); }
});

test('a request that never answers times out into an error with retry', async () => {
  let hang = false;
  const { page, browser } = await openTransactions({
    intercept: (name) => (hang && name === 'listTransactions' ? new Promise(() => {}) : undefined)
  });
  try {
    await page.evaluate(() => { apiRequestTimeoutMs = 300; });
    hang = true;
    await page.click('#business-tabs button:has-text("ครัวเรือน")');
    await page.waitForFunction(() => document.querySelector('#status button'), null, { timeout: 5000 });
    assert.match(await statusText(page), /ไม่สามารถโหลดรายการได้/);
    hang = false;
    await page.click('#status button');
    await page.waitForFunction(() => document.getElementById('status')!.hidden && document.querySelectorAll('#transaction-list .transaction-entry').length === 2, null, { timeout: 5000 });
  } finally { await browser.close(); }
});

test('a server error response also offers retry', async () => {
  let failing = false;
  const { page, browser } = await openTransactions({
    intercept: (name) => (failing && name === 'listTransactions' ? { ok: false, error: { code: 'INTERNAL_ERROR', message: 'เกิดข้อผิดพลาด กรุณาลองใหม่' } } : undefined)
  });
  try {
    failing = true;
    await page.click('#apply-filters');
    await page.waitForFunction(() => document.querySelector('#status button'), null, { timeout: 5000 });
    failing = false;
    await page.click('#status button');
    await page.waitForFunction(() => document.getElementById('status')!.hidden && document.querySelectorAll('#transaction-list .transaction-entry').length === 6, null, { timeout: 5000 });
  } finally { await browser.close(); }
});

test('rapid business switching on the transactions screen shows the last selection even if an older response arrives later', async () => {
  const { page, browser } = await openTransactions({
    intercept: async (name, args, server) => {
      if (name !== 'listTransactions' || (args[0] as ListTransactionsParams).businessId !== 'household') return undefined;
      await new Promise((resolve) => setTimeout(resolve, 500));
      return server.listTransactions(args[0] as ListTransactionsParams);
    }
  });
  try {
    await page.click('#business-tabs button:has-text("ครัวเรือน")');
    await page.click('#business-tabs button:has-text("ร้านค้า")');
    await page.waitForTimeout(900);
    assert.equal(await rowCount(page), 1);
    assert.equal(await statusText(page), '');
  } finally { await browser.close(); }
});

test('a dashboard response discarded while on another screen does not leave the dashboard stuck loading', async () => {
  const { page, browser } = await openApp({
    intercept: async (name, args, server) => {
      if (name !== 'getDashboard' || (args[0] as DashboardParams).businessId === 'ALL') return undefined;
      await new Promise((resolve) => setTimeout(resolve, 400));
      return server.getDashboard(args[0] as DashboardParams);
    }
  });
  try {
    await page.click('#business-tabs button:has-text("ครัวเรือน")');
    await page.waitForTimeout(150);
    await page.click('#bottom-nav button[data-screen=transactions]');
    await page.waitForTimeout(700);
    await page.click('#bottom-nav button[data-screen=dashboard]');
    await page.waitForFunction(() => document.getElementById('status')!.hidden && !/dashboard-(initial|switching)/.test(document.getElementById('dashboard')!.className), null, { timeout: 5000 });
    assert.equal(await page.textContent('#summary-income'), '฿5,000');
  } finally { await browser.close(); }
});

test('period buttons on the profit screen do not leave a loading status behind', async () => {
  const { page, browser } = await openApp();
  try {
    await page.click('#bottom-nav button[data-screen=profit]');
    await page.waitForFunction(() => document.getElementById('status')!.hidden && document.getElementById('profit-table')!.children.length > 0);
    // The dashboard period controls are hidden on this screen (it has its own month); a script click must still not leave a status.
    assert.equal(await page.isVisible('#range-tabs'), false);
    assert.equal(await page.isVisible('#business-tabs'), true);
    await page.evaluate(() => (document.querySelector('#range-tabs [data-range=month]')! as HTMLElement).click());
    await settled(page);
    assert.doesNotMatch(await statusText(page), /กำลังโหลด/);
  } finally { await browser.close(); }
});

test('a vendor that Sheets stored as a date (e.g. "7-11") does not break the transactions list', async () => {
  const { page, browser } = await openTransactions({
    seed: (server) => {
      const sheet = server.SpreadsheetApp.getActiveSpreadsheet().getSheetByName('transactions');
      sheet!.values[1][sheet!.values[0].indexOf('vendor')] = new Date(Date.UTC(2026, 6, 11));
      sheet!.dateDisplay = () => '7-11';
    }
  });
  try {
    assert.equal(await rowCount(page), 6);
    assert.equal(await statusText(page), '');
  } finally { await browser.close(); }
});

test('an empty (null) server response becomes an error with retry on the dashboard too', async () => {
  let empty = false;
  const { page, browser } = await openApp({ intercept: (name) => (empty && name === 'getDashboard' ? null : undefined) });
  try {
    empty = true;
    await page.click('#business-tabs button:has-text("ครัวเรือน")');
    await page.waitForFunction(() => document.querySelector('#status button'), null, { timeout: 5000 });
    empty = false;
    await page.click('#status button');
    await page.waitForFunction(() => document.getElementById('status')!.hidden && document.getElementById('summary-income')!.textContent === '฿5,000', null, { timeout: 5000 });
  } finally { await browser.close(); }
});
