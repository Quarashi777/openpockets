import assert from 'node:assert/strict';
import test from 'node:test';
import { openApp } from '../helpers/live-page.ts';
import type { Intercept } from '../helpers/live-page.ts';

test('the app starts with one call: getBootstrap brings the first home numbers and getDashboard is not called', async () => {
  const { page, browser, calls, consoleErrors } = await openApp();
  try {
    await page.waitForFunction(() => document.getElementById('summary-income')!.textContent!.includes('฿'));
    const names = calls.map((call) => call.name);
    assert.deepEqual(names, ['getBootstrap']);
    const anchorDate = await page.evaluate(() => appState.anchorDate);
    assert.deepEqual(calls[0].args, [{ dashboard: { businessId: 'ALL', range: 'day', anchorDate } }]);
    // The first data is stored as a loadDashboard response would be, so a later home visit shows it at once.
    const income = await page.locator('#summary-income').textContent();
    assert.ok(await page.evaluate(() => !!dashboardCache.get(dashboardCacheKey({ businessId: appState.businessId, range: appState.range, anchorDate: appState.anchorDate }))));
    assert.ok(income);
    assert.deepEqual(consoleErrors, []);
  } finally { await browser.close(); }
});

const dropHome: Intercept = (name, args, server) => {
  if (name !== 'getBootstrap') return undefined;
  const result = JSON.parse(JSON.stringify(server.getBootstrap(...(args as [BootstrapParams]))));
  delete result.data.dashboard;
  return result;
};

test('without home data in getBootstrap the app calls getDashboard as before', async () => {
  const { page, browser, calls } = await openApp({ intercept: dropHome });
  try {
    await page.waitForFunction(() => document.getElementById('summary-income')!.textContent!.includes('฿'));
    assert.deepEqual(calls.map((call) => call.name), ['getBootstrap', 'getDashboard']);
  } finally { await browser.close(); }
});

test('home data for another day than the owner\'s today is not used, and getDashboard asks for the owner\'s today', async () => {
  const otherDay: Intercept = (name, args, server) => {
    if (name !== 'getBootstrap') return undefined;
    const result = JSON.parse(JSON.stringify(server.getBootstrap(...(args as [BootstrapParams]))));
    result.data.dashboard.params.anchorDate = '2000-01-01';
    return result;
  };
  const { page, browser, calls } = await openApp({ intercept: otherDay });
  try {
    await page.waitForFunction(() => document.getElementById('summary-income')!.textContent!.includes('฿'));
    assert.deepEqual(calls.map((call) => call.name), ['getBootstrap', 'getDashboard']);
    assert.equal((calls[1].args[0] as DashboardParams).anchorDate, await page.evaluate(() => appState.anchorDate));
  } finally { await browser.close(); }
});

test('an unregistered user still gets the startup error with retry and no home request', async () => {
  const { page, browser } = await openApp();
  try {
    const state = await page.evaluate(async () => {
      const requested: string[] = [];
      apiRequest = ((name: string) => { requested.push(name); return Promise.resolve({ ok: false, error: { code: 'UNAUTHORIZED', message: 'ไม่มีสิทธิ์เข้าใช้งาน' } }); }) as unknown as typeof apiRequest;
      await startApp();
      return { requested, dashboardHidden: document.getElementById('dashboard')!.hidden, message: document.getElementById('status')!.childNodes[0].textContent,
        retry: Array.from(document.querySelectorAll('#status button')).map((button) => button.textContent) };
    });
    assert.deepEqual(state, { requested: ['getBootstrap'], dashboardHidden: true, message: 'ไม่มีสิทธิ์เข้าใช้งาน', retry: ['ลองอีกครั้ง'] });
  } finally { await browser.close(); }
});
