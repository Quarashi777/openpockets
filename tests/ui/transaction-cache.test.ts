import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { openApp } from '../helpers/live-page.ts';
import type { ApiCall, OpenAppOptions } from '../helpers/live-page.ts';
import type { Page } from 'playwright';
import { loadClientI18n } from '../helpers/client-i18n.ts';

const file = path.resolve(import.meta.dirname, '..', '..', 'dist', 'ui', 'app.html');
function subject() { const c = vm.createContext({ console, Intl, Date, setTimeout, clearTimeout });loadClientI18n(c); vm.runInContext(fs.readFileSync(file, 'utf8').replace(/<\/?script>/g, ''), c); return c; }

const QUERY = { businessId: 'ALL', from: '2026-10-01', to: '2026-10-31', type: '', categoryId: '', limit: 50, offset: 0 };

test('the list cache lives for five minutes', () => {
  const context = subject();
  assert.equal(context.TRANSACTION_CACHE_TTL_MS, 5 * 60 * 1000);
});

test('the list cache returns a stored result until it expires', () => {
  const context = subject();
  let now = 1000;
  const cache = context.createTransactionCache(300000, () => now);
  const key = cache.key('a@example.com', QUERY);
  assert.equal(cache.get(key), null);
  cache.set(key, { total: 1 }, cache.generation());
  now += 299999;
  assert.equal(cache.get(key).total, 1);
  now += 1;
  assert.equal(cache.get(key), null);
});

test('the list cache key separates user, business, period, search conditions and page', () => {
  const cache = subject().createTransactionCache(300000, () => 0);
  const base = cache.key('a@example.com', QUERY);
  const variants = [
    cache.key('b@example.com', QUERY),
    ...[{ businessId: 'household' }, { from: '2026-09-01' }, { to: '2026-10-30' }, { type: 'expense' }, { categoryId: 'hh_food' }, { offset: 50 }]
      .map((change) => cache.key('a@example.com', Object.assign({}, QUERY, change)))
  ];
  assert.equal(new Set([base].concat(variants)).size, variants.length + 1);
  assert.equal(cache.key('a@example.com', Object.assign({}, QUERY)), base);
});

test('clearing the list cache drops everything and rejects results from requests that started before it', () => {
  const cache = subject().createTransactionCache(300000, () => 0);
  const key = cache.key('a@example.com', QUERY);
  cache.set(key, { total: 1 }, cache.generation());
  const startedBeforeWrite = cache.generation();
  cache.clear();
  assert.equal(cache.get(key), null);
  cache.set(key, { total: 99 }, startedBeforeWrite);
  assert.equal(cache.get(key), null, 'a response that was in flight during a write must not be kept');
  cache.set(key, { total: 2 }, cache.generation());
  assert.equal(cache.get(key), null, 'the first response after a write is shown but not kept');
  cache.set(key, { total: 3 }, cache.generation());
  assert.equal(cache.get(key).total, 3);
});

test('after a write, the first response for each list is not kept, so a stale read is asked again next time', () => {
  const cache = subject().createTransactionCache(300000, () => 0);
  const key = cache.key('a@example.com', QUERY);
  const other = cache.key('a@example.com', Object.assign({}, QUERY, { offset: 50 }));
  cache.set(key, { total: 1 }, cache.generation());
  assert.equal(cache.get(key).total, 1, 'before any write the first response is kept');
  cache.clear();
  cache.set(key, { total: 'stale' }, cache.generation());
  assert.equal(cache.get(key), null);
  cache.set(other, { total: 'stale' }, cache.generation());
  assert.equal(cache.get(other), null);
  cache.set(key, { total: 'fresh' }, cache.generation());
  assert.equal(cache.get(key).total, 'fresh');
});

const listCalls = (calls: ApiCall[]) => calls.filter((call) => call.name === 'listTransactions').length;

async function openTransactions(options?: OpenAppOptions) {
  const app = await openApp(options);
  try {
    await app.page.click('#bottom-nav button[data-screen=transactions]');
    await app.page.waitForFunction(() => document.getElementById('status')!.hidden && document.querySelectorAll('#transaction-list .transaction-entry').length === 6);
  } catch (error) { await app.browser.close(); throw error; }
  return app;
}

// Clicks and reports the list in the same task: a cache hit renders before the click handler returns.
const clickAndRead = (page: Page, selector: string) => page.evaluate((target) => {
  (document.querySelector(target)! as HTMLElement).click();
  const status = document.getElementById('status');
  return { rows: document.querySelectorAll('#transaction-list .transaction-entry').length, status: status!.hidden ? '' : status!.textContent };
}, selector);

async function showBusiness(page: Page, name: string, count: number) {
  await page.click(`#business-tabs button:has-text("${name}")`);
  await page.waitForFunction((n) => document.getElementById('status')!.hidden && document.querySelectorAll('#transaction-list .transaction-entry').length === n, count);
}

test('going back to a business already shown renders at once without asking the server', async () => {
  const { page, browser, calls } = await openTransactions();
  try {
    await showBusiness(page, 'ครัวเรือน', 2);
    assert.equal(listCalls(calls), 2);
    const shown = await page.evaluate(() => {
      (Array.from(document.querySelectorAll('#business-tabs button')).find((button) => button.textContent === 'ทั้งหมด')! as HTMLElement).click();
      return { rows: document.querySelectorAll('#transaction-list .transaction-entry').length, hidden: document.getElementById('status')!.hidden };
    });
    assert.deepEqual(shown, { rows: 6, hidden: true });
    assert.equal(listCalls(calls), 2);
  } finally { await browser.close(); }
});

test('stepping to the previous month and back reuses the stored lists', async () => {
  const { page, browser, calls } = await openTransactions();
  try {
    // The page opens on the whole of October, so coming back to October is already a hit.
    await page.click('#period-prev');
    await page.waitForFunction(() => /ยังไม่มีข้อมูล/.test(document.getElementById('status')!.textContent));
    await page.click('#period-next');
    await page.waitForFunction(() => document.getElementById('status')!.hidden && document.querySelectorAll('#transaction-list .transaction-entry').length === 6);
    assert.equal(listCalls(calls), 2);
    assert.deepEqual(await clickAndRead(page, '#period-prev'), { rows: 0, status: 'ยังไม่มีข้อมูลในช่วงนี้' });
    assert.deepEqual(await clickAndRead(page, '#period-next'), { rows: 6, status: '' });
    assert.equal(listCalls(calls), 2);
  } finally { await browser.close(); }
});

test('an entry older than five minutes is fetched again', async () => {
  const { page, browser, calls } = await openTransactions();
  try {
    await showBusiness(page, 'ครัวเรือน', 2);
    await page.clock.setFixedTime('2026-10-13T05:05:01Z');
    await showBusiness(page, 'ทั้งหมด', 6);
    assert.equal(listCalls(calls), 3);
  } finally { await browser.close(); }
});

test('the search button always fetches fresh data', async () => {
  const { page, browser, calls } = await openTransactions();
  try {
    await page.click('#apply-filters');
    await page.waitForFunction(() => document.getElementById('status')!.hidden);
    assert.equal(listCalls(calls), 2);
  } finally { await browser.close(); }
});

test('a successful edit, create or delete drops every stored list', async () => {
  const { page, browser, calls } = await openTransactions();
  try {
    await showBusiness(page, 'ครัวเรือน', 2);
    await showBusiness(page, 'ทั้งหมด', 6);
    assert.equal(listCalls(calls), 2);
    const result = await page.evaluate(() => apiRequest('deleteTransaction', ['a', 'ua']));
    assert.equal(result.ok, true);
    await showBusiness(page, 'ครัวเรือน', 1);
    assert.equal(listCalls(calls), 3);
    await showBusiness(page, 'ทั้งหมด', 5);
    assert.equal(listCalls(calls), 4);
  } finally { await browser.close(); }
});

// A read right after a write may still see the row as it was (seen on /dev: ดูใบเสร็จ stayed after ลบรูป), so the list
// shown first after a write is asked for again on the next visit instead of being kept for five minutes.
test('after an edit, the first list shown is fetched again on the next visit and only then reused', async () => {
  const { page, browser, calls } = await openTransactions();
  try {
    await showBusiness(page, 'ครัวเรือน', 2);
    assert.equal(listCalls(calls), 2);
    assert.equal((await page.evaluate(() => apiRequest('deleteTransaction', ['a', 'ua']))).ok, true);
    await showBusiness(page, 'ทั้งหมด', 5);
    await showBusiness(page, 'ครัวเรือน', 1);
    assert.equal(listCalls(calls), 4);
    await showBusiness(page, 'ทั้งหมด', 5);
    await showBusiness(page, 'ครัวเรือน', 1);
    assert.equal(listCalls(calls), 6, 'the first lists after the write were not kept');
    await showBusiness(page, 'ทั้งหมด', 5);
    assert.equal(listCalls(calls), 6, 'the second list after the write is reused');
  } finally { await browser.close(); }
});

test('a failed list request is not stored, so retrying asks the server again', async () => {
  let fail = false;
  const { page, browser, calls } = await openTransactions({
    intercept: (name) => (fail && name === 'listTransactions' ? { ok: false, error: { code: 'DATA_READ_FAILED', message: 'x' } } : undefined)
  });
  try {
    fail = true;
    await page.click('#business-tabs button:has-text("ครัวเรือน")');
    await page.waitForFunction(() => document.querySelector('#status button'));
    fail = false;
    await page.click('#status button');
    await page.waitForFunction(() => document.getElementById('status')!.hidden && document.querySelectorAll('#transaction-list .transaction-entry').length === 2);
    assert.equal(listCalls(calls), 3);
  } finally { await browser.close(); }
});

test('saving a category, business or user setting drops every stored list so renamed names show at once', async () => {
  const { page, browser, calls } = await openTransactions();
  try {
    await showBusiness(page, 'ครัวเรือน', 2);
    await showBusiness(page, 'ทั้งหมด', 6);
    assert.equal(listCalls(calls), 2);
    const result = await page.evaluate(() => apiRequest('updateCategory', [{ id: 'hh_food', patch: { nameTh: 'อาหารและน้ำ' } }]));
    assert.equal(result.ok, true);
    await showBusiness(page, 'ครัวเรือน', 2);
    assert.equal(listCalls(calls), 3);
    assert.match(await page.locator('#transaction-list').innerText(), /อาหารและน้ำ/);
  } finally { await browser.close(); }
});
