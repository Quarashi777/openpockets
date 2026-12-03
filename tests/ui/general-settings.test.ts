import assert from 'node:assert/strict';
import test from 'node:test';
import { openApp } from '../helpers/live-page.ts';
import type { Page } from 'playwright';

const idle = (page: Page) => page.waitForFunction(() => { const el = document.getElementById('status'); return el!.hidden || !/กำลังโหลด/.test(el!.textContent); }, null, { timeout: 5000 });
const SUNDAY_LABEL = 'เดือนอ้างอิง: ตุลาคม 2026 · ช่วงรวม: 2026-09-27 – 2026-10-31';

test('the general tab shows the saved week start and a Sunday start moves the week view, the list dates and home together', async () => {
  const { page, browser, calls, server } = await openApp();
  try {
    await page.evaluate(() => showScreen('settings'));
    await idle(page);
    await page.click('[data-settings-target=general]');
    assert.equal(await page.isVisible('#general-settings-form'), true);
    assert.equal(await page.inputValue('#general-week-start'), 'monday');
    await page.selectOption('#general-week-start', 'sunday');
    await page.click('#general-settings-save');
    await page.waitForFunction(() => document.getElementById('general-settings-status')!.textContent === 'บันทึกแล้ว');
    assert.deepEqual(calls.filter((call) => call.name === 'updateGeneralSettings').map((call) => call.args[0]), [{ weekStart: 'sunday', timezone: 'Asia/Bangkok', currency: 'THB' }]);
    assert.equal(server.readAll_('settings').find((row) => row.key === 'week_start')!.value, 'sunday');

    await page.evaluate(() => showScreen('dashboard'));
    await page.click('#range-tabs [data-range=week]');
    await page.waitForFunction(() => document.getElementById('status')!.hidden && dashboardDataLoaded);
    assert.equal(await page.textContent('#period-label'), SUNDAY_LABEL);
    const sent = calls.filter((call) => call.name === 'getDashboard').slice(-1)[0].args[0];
    assert.equal(sent.range, 'week');
    // The label after the server answer is the server's own period text; it must equal the client one.
    await page.waitForTimeout(300);
    assert.equal(await page.textContent('#period-label'), SUNDAY_LABEL);

    await page.evaluate(() => showScreen('transactions'));
    await idle(page);
    assert.deepEqual(await page.evaluate(() => [(document.getElementById('filter-from')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value, (document.getElementById('filter-to')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value]), ['2026-09-27', '2026-10-31']);
  } finally { await browser.close(); }
});

test('a saved Sunday start is used from the first load', async () => {
  const { page, browser, server } = await openApp({ seed: (s) => { s.withMasterLock_(() => s.updateRow_('settings', 'week_start', { value: 'sunday' })); } });
  try {
    // A saved Sunday start is used from the first load.
    await page.click('#range-tabs [data-range=week]');
    await page.waitForFunction(() => document.getElementById('status')!.hidden && dashboardDataLoaded);
    assert.equal(await page.textContent('#period-label'), SUNDAY_LABEL);
    assert.equal(server.readAll_('settings').find((row) => row.key === 'week_start')!.value, 'sunday');
  } finally { await browser.close(); }
});

test('with transactions the currency is locked, and a saved currency changes amounts and the amount field', async () => {
  const { page, browser } = await openApp({ seed: (s) => { s.withMasterLock_(() => s.upsertSetting_('currency', 'JPY')); } });
  try {
    await page.waitForFunction(() => /^¥/.test(document.getElementById('summary-income')!.textContent));
    assert.match((await page.textContent('#summary-expense'))!, /^¥[\d,]+$/);
    assert.deepEqual(await page.evaluate(() => [document.getElementById('form-amount-unit')!.textContent, (document.getElementById('form-amount')! as HTMLInputElement).step, (document.getElementById('form-amount')! as HTMLInputElement).min]), ['JPY', '1', '1']);
    await page.evaluate(() => showScreen('settings'));
    await idle(page);
    await page.click('[data-settings-target=general]');
    assert.equal(await page.inputValue('#general-currency'), 'JPY');
    assert.equal(await page.isDisabled('#general-currency'), true);
    assert.equal(await page.isVisible('#general-currency-locked'), true);
  } finally { await browser.close(); }
});

test('Thai Baht keeps the original amount field', async () => {
  const { page, browser } = await openApp();
  try {
    assert.deepEqual(await page.evaluate(() => [document.getElementById('form-amount-unit')!.textContent, (document.getElementById('form-amount')! as HTMLInputElement).step, (document.getElementById('form-amount')! as HTMLInputElement).min]), ['บาท', '0.01', '0.01']);
    assert.match((await page.textContent('#summary-income'))!, /^฿/);
  } finally { await browser.close(); }
});
