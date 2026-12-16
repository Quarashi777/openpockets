import assert from 'node:assert/strict';
import test from 'node:test';
import type { Page } from 'playwright';
import { openApp } from '../helpers/live-page.ts';

// The fixed add button must never cover a save button: it is hidden while a savings form is open (the transaction form
// already hid it), and shown again on the savings list.
const fabShown = (page: Page) => page.evaluate(() => getComputedStyle(document.getElementById('add-transaction')!).display !== 'none');
const fabCovers = (page: Page, selector: string) => page.evaluate((target) => {
  const fab = document.getElementById('add-transaction')!;
  if (getComputedStyle(fab).display === 'none') return false;
  const a = fab.getBoundingClientRect(); const b = document.querySelector(target)!.getBoundingClientRect();
  return !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
}, selector);

for (const width of [390, 1280]) {
  test(`the add button does not cover the savings save buttons (${width}px)`, async () => {
    const { page, browser, consoleErrors } = await openApp({ pageOptions: { viewport: { width, height: 800 } } });
    try {
      await page.evaluate(() => { let next = 0; crypto.randomUUID = () => `123e4567-e89b-42d3-a456-${String(++next).padStart(12, '0')}` as `${string}-${string}-${string}-${string}-${string}`; });
      await page.locator('#bottom-nav [data-screen=savings]').click();
      await page.waitForFunction(() => document.getElementById('status')!.hidden && document.getElementById('savings-screen')!.childElementCount > 0);
      // Only the desktop shows the floating button; the phone has the add tab in the bottom bar instead.
      assert.equal(await fabShown(page), width > 520);
      await page.click('#savings-new-goal');
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      assert.equal(await fabShown(page), false);
      assert.equal(await fabCovers(page, '#savings-goal-save'), false);
      await page.fill('#savings-goal-name', 'เที่ยว');
      await page.click('#savings-goal-save');
      await page.waitForFunction(() => document.querySelector('.savings-goal-card'));
      assert.equal(await fabShown(page), width > 520);
      await page.locator('.savings-goal-card').first().locator('.savings-deposit').click();
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      assert.equal(await fabShown(page), false);
      assert.equal(await fabCovers(page, '#savings-save'), false);
      assert.deepEqual(consoleErrors, []);
    } finally { await browser.close(); }
  });
}
