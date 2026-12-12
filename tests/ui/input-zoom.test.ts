import assert from 'node:assert/strict';
import test from 'node:test';
import type { Page } from 'playwright';
import { openApp } from '../helpers/live-page.ts';

// iOS WebKit zooms into any field whose font is under 16px when it gets focus, and the page then spills sideways.
// The guard is app-wide CSS (styles.html), so every field on every screen must keep at least 16px.
const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };

const smallFields = (page: Page) => page.evaluate(() => Array.from(document.querySelectorAll('input:not([type=hidden]):not([type=file]), select, textarea'))
  .filter((field) => (field as HTMLElement).offsetParent !== null)
  .map((field) => ({ id: field.id || field.className || field.tagName, size: parseFloat(getComputedStyle(field).fontSize) }))
  .filter((field) => field.size < 16));

const fieldBox = (page: Page, selector: string) => page.locator(selector).evaluate((input) => {
  const style = getComputedStyle(input);
  return { height: Math.round(input.getBoundingClientRect().height), padding: style.paddingLeft, align: style.textAlign, radius: style.borderTopLeftRadius, size: style.fontSize };
});

async function showSavingsForms(page: Page) {
  await page.evaluate(() => { let next = 1; crypto.randomUUID = () => `123e4567-e89b-42d3-a456-${String(next++).padStart(12, '0')}` as `${string}-${string}-${string}-${string}-${string}`; });
  await page.locator('#bottom-nav [data-screen=savings]').click();
  await page.click('#business-tabs button:has-text("ครัวเรือน")');
  await page.waitForFunction(() => document.getElementById('status')!.hidden && document.getElementById('savings-screen')!.childElementCount > 0);
}

test('every field in the app keeps a 16px font at iPhone width so iOS does not zoom on focus', async () => {
  const { page, browser, consoleErrors } = await openApp({ pageOptions: phone });
  try {
    const checked: string[] = [];
    const check = async (where: string) => {
      assert.deepEqual(await smallFields(page), [], where);
      checked.push(where);
    };
    await check('home');
    await page.locator('#bottom-nav [data-screen=transactions]').click();
    await check('transactions');
    await page.evaluate(() => { crypto.randomUUID = () => '123e4567-e89b-42d3-a456-426614174000'; showManualForm(null); });
    await check('transaction form');
    await page.evaluate(() => { document.getElementById('transaction-form-screen')!.hidden = true; });
    await showSavingsForms(page);
    await page.click('#savings-new-goal');
    await check('savings goal form');
    await page.fill('#savings-goal-name', 'เที่ยว');
    await page.click('#savings-goal-save');
    await page.waitForSelector('.savings-deposit');
    await page.locator('.savings-deposit').first().click();
    await check('savings deposit form');
    await page.locator('#settings-gear').click();
    for (const target of await page.locator('[data-settings-target]').evaluateAll((items) => items.map((item) => item.getAttribute('data-settings-target')))) {
      await page.click(`[data-settings-target=${target}]`);
      await check('settings ' + target);
    }
    // Fields made later by any screen get the same guard, whatever container they sit in.
    const containers = ['.inline-form', '.business-opening-cash', '.settings-form-grid', '.filters', '.savings-field', '.panel'];
    const sizes = await page.evaluate((list) => list.map((selector) => {
      const box = document.createElement('div'); box.className = selector.slice(1);
      const input = document.createElement('input'); box.appendChild(input); document.body.appendChild(box);
      const size = parseFloat(getComputedStyle(input).fontSize); box.remove(); return size;
    }), containers);
    sizes.forEach((size, index) => assert.ok(size >= 16, `${containers[index]} input ${size}px`));
    assert.ok(checked.length >= 6);
    assert.deepEqual(consoleErrors, []);
  } finally { await browser.close(); }
});

test('the savings deposit form looks like the transaction form at 390px: left date, same height and padding', async () => {
  const { page, browser, consoleErrors } = await openApp({ pageOptions: phone });
  try {
    await page.evaluate(() => { crypto.randomUUID = () => '123e4567-e89b-42d3-a456-426614174000'; showManualForm(null); });
    const transaction = { amount: await fieldBox(page, '#form-amount'), date: await fieldBox(page, '#form-date'), note: await fieldBox(page, '#form-note') };
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/zoom-transaction-form-390.png`, fullPage: true });
    await page.evaluate(() => { document.getElementById('transaction-form-screen')!.hidden = true; });
    await showSavingsForms(page);
    await page.click('#savings-new-goal');
    await page.fill('#savings-goal-name', 'เที่ยว');
    await page.click('#savings-goal-save');
    await page.waitForSelector('.savings-deposit');
    await page.locator('.savings-deposit').first().click();
    const savings = { amount: await fieldBox(page, '#savings-amount'), date: await fieldBox(page, '#savings-date'), note: await fieldBox(page, '#savings-note') };
    assert.deepEqual(savings.amount, transaction.amount);
    // The transaction note is a textarea; the savings note is a one-line input, so it matches the amount field.
    assert.deepEqual(savings.note, transaction.amount);
    assert.equal(savings.date.align, 'left');
    assert.equal(savings.date.height, transaction.date.height);
    assert.equal(savings.date.padding, transaction.date.padding);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'savings form overflows sideways');
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/zoom-savings-deposit-390.png`, fullPage: true });
    assert.deepEqual(consoleErrors, []);
  } finally { await browser.close(); }
});
