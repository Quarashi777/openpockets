const assert = require('node:assert/strict');
const test = require('node:test');
const { openApp } = require('../helpers/live-page');

const idle = (page) => page.waitForFunction(() => { const el = document.getElementById('status'); return el.hidden || !/กำลังโหลด/.test(el.textContent); }, null, { timeout: 5000 });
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
    await page.waitForFunction(() => document.getElementById('general-settings-status').textContent === 'บันทึกแล้ว');
    assert.deepEqual(calls.filter((call) => call.name === 'updateGeneralSettings').map((call) => call.args[0]), [{ weekStart: 'sunday', timezone: 'Asia/Bangkok' }]);
    assert.equal(server.readAll_('settings').find((row) => row.key === 'week_start').value, 'sunday');

    await page.evaluate(() => showScreen('dashboard'));
    await page.click('#range-tabs [data-range=week]');
    await page.waitForFunction(() => document.getElementById('status').hidden && dashboardDataLoaded);
    assert.equal(await page.textContent('#period-label'), SUNDAY_LABEL);
    const sent = calls.filter((call) => call.name === 'getDashboard').slice(-1)[0].args[0];
    assert.equal(sent.range, 'week');
    // The label after the server answer is the server's own period text; it must equal the client one.
    await page.waitForTimeout(300);
    assert.equal(await page.textContent('#period-label'), SUNDAY_LABEL);

    await page.evaluate(() => showScreen('transactions'));
    await idle(page);
    assert.deepEqual(await page.evaluate(() => [document.getElementById('filter-from').value, document.getElementById('filter-to').value]), ['2026-09-27', '2026-10-31']);
  } finally { await browser.close(); }
});

test('a saved Sunday start is used from the first load', async () => {
  const { page, browser, server } = await openApp({ seed: (s) => { s.withMasterLock_(() => s.updateRow_('settings', 'week_start', { value: 'sunday' })); } });
  try {
    // A saved Sunday start is used from the first load.
    await page.click('#range-tabs [data-range=week]');
    await page.waitForFunction(() => document.getElementById('status').hidden && dashboardDataLoaded);
    assert.equal(await page.textContent('#period-label'), SUNDAY_LABEL);
    assert.equal(server.readAll_('settings').find((row) => row.key === 'week_start').value, 'sunday');
  } finally { await browser.close(); }
});
