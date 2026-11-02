const assert = require('node:assert/strict');
const test = require('node:test');
const { openApp } = require('../helpers/live-page');

test('leaving home within the 100 ms delay after moving the period leaves no loading message on the list', async () => {
  const { page, browser } = await openApp();
  try {
    await page.evaluate(() => { document.getElementById('period-prev').click(); showScreen('transactions'); });
    await page.waitForTimeout(400);
    const status = await page.evaluate(() => { const el = document.getElementById('status'); return [appState.screen, el.hidden ? '' : el.textContent]; });
    assert.equal(status[0], 'transactions');
    assert.doesNotMatch(status[1], /กำลังโหลด/);
    await page.evaluate(() => showScreen('dashboard'));
    await page.waitForFunction(() => document.getElementById('period-label').textContent === 'กันยายน 2026' && document.getElementById('status').hidden);
  } finally { await browser.close(); }
});

test('returning to home shows its stored data at once without the loading screen, then the newer data', async () => {
  let slow = false;
  const { page, browser, server } = await openApp({ intercept: async (name) => { if (slow && name === 'getDashboard') await new Promise((resolve) => setTimeout(resolve, 800)); } });
  try {
    const before = await page.textContent('#summary-expense');
    await page.evaluate(() => showScreen('transactions'));
    await page.waitForFunction(() => document.getElementById('status').hidden);
    // Moving away and back on the list marks home stale for the same period.
    await page.click('#period-prev');
    await page.click('#period-next');
    await page.waitForFunction(() => document.getElementById('status').hidden);
    server.appendRow_('transactions', { id: 'new', businessId: 'household', type: 'expense', date: '2026-10-05', amount: 1000, categoryId: 'hh_food', vendor: 'new', note: '',
      paymentMethod: '', inputMethod: 'manual', receiptFileId: '', receiptUrl: '', createdBy: 'owner@example.com', createdAt: '2026-10-05T10:00:00+07:00', updatedAt: 'unew', status: 'active', requestId: 'rnew' });
    slow = true;
    const shown = await page.evaluate(() => {
      showScreen('dashboard');
      const dashboard = document.getElementById('dashboard');
      return [document.getElementById('summary-expense').textContent, dashboard.classList.contains('dashboard-switching'), document.getElementById('status').hidden];
    });
    assert.deepEqual(shown, [before, false, true]);
    await page.waitForFunction((old) => document.getElementById('summary-expense').textContent !== old, before, { timeout: 5000 });
    assert.notEqual(await page.textContent('#summary-expense'), before);
  } finally { await browser.close(); }
});
