import assert from 'node:assert/strict';
import test from 'node:test';
import type { Page } from 'playwright';
import { openApp } from '../helpers/live-page.ts';

// P9-M3: บันทึกเป็นรายจ่ายด้วย on the withdrawal form, what each withdrawal was used for in the passbook, and ใช้เงินออม
// on the transaction form with its warning before saving (Q1-Q3).
async function stubRequestIds(page: Page) {
  await page.evaluate(() => { let next = Date.now() % 100000000; crypto.randomUUID = () => `123e4567-e89b-42d3-a456-${String(++next).padStart(12, '0')}` as `${string}-${string}-${string}-${string}-${string}`; });
}

async function openSavings(page: Page) {
  await page.locator('#bottom-nav [data-screen=savings]').click();
  await page.waitForFunction(() => document.getElementById('status')!.hidden && document.getElementById('savings-screen')!.childElementCount > 0);
}

// Household tab, one goal with ฿1,000 saved.
async function goalWithMoney(page: Page) {
  await page.click('#business-tabs button:has-text("ครัวเรือน")');
  await stubRequestIds(page);
  await openSavings(page);
  await page.click('#savings-new-goal');
  await page.fill('#savings-goal-name', 'ประกัน');
  await page.click('#savings-goal-save');
  await page.waitForSelector('.savings-goal-card');
  await page.locator('.savings-goal-card .savings-deposit').click();
  await page.fill('#savings-amount', '1000');
  await page.click('#savings-save');
  await page.waitForFunction(() => document.querySelector('#savings-total strong')?.textContent === '฿1,000');
}

const activeLinks = (server: { readAll_(name: 'savings'): SavingsRow[] }) => server.readAll_('savings').filter((row) => row.kind === 'link' && row.status === 'active')
  .map((row) => [row.withdrawId ? 'withdraw' : 'cash', row.amountSatang]);

test('a withdrawal records its expenses too; the passbook shows what it was used for', async () => {
  const { page, browser, consoleErrors, server } = await openApp();
  try {
    await goalWithMoney(page);
    await page.locator('.savings-goal-card .savings-withdraw').click();
    assert.equal(await page.locator('#savings-record-expense').isChecked(), false);
    assert.equal(await page.locator('.savings-expense').count(), 0);
    await page.fill('#savings-amount', '600');
    await page.check('#savings-record-expense');
    // Typing is kept when a chip re-renders the form.
    await page.fill('#savings-expense-amount-0', '450');
    await page.fill('#savings-expense-vendor-0', 'โรงพยาบาล');
    await page.locator('.savings-expense').first().locator('button:has-text("ค่ารักษาพยาบาล")').click();
    assert.equal(await page.inputValue('#savings-expense-amount-0'), '450');
    assert.equal(await page.inputValue('#savings-amount'), '600');
    await page.click('.savings-expense-add');
    await page.fill('#savings-expense-amount-1', '200');
    await page.click('#savings-save');
    assert.equal(await page.locator('.savings-error').textContent(), 'กรุณาเลือกหมวดหมู่');
    await page.locator('.savings-expense').nth(1).locator('button:has-text("อาหารและเครื่องดื่ม")').click();
    await page.click('#savings-save');
    assert.equal(await page.locator('.savings-error').textContent(), 'ยอดรายจ่ายรวมเกินยอดที่ถอน');
    await page.fill('#savings-expense-amount-1', '100');
    await page.click('#savings-save');
    await page.waitForFunction(() => document.querySelector('#savings-total strong')?.textContent === '฿400');
    assert.deepEqual(activeLinks(server), [['withdraw', 45000], ['withdraw', 10000]]);

    await page.locator('.savings-goal-card .savings-goal-open').click();
    const links = await page.locator('.savings-entry.withdraw .savings-entry-links').innerText();
    assert.match(links, /ค่ารักษาพยาบาล\s+฿450/);
    assert.match(links, /อาหารและเครื่องดื่ม\s+฿100/);
    assert.match(links, /ใช้ไป ฿550 จาก ฿600/);
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/savings-passbook-links.png`, fullPage: true });
    assert.deepEqual(consoleErrors, []);
  } finally { await browser.close(); }
});

test('ใช้เงินออม on an expense: goals of its business only, a warning above the withdrawals, hidden for income', async () => {
  const { page, browser, consoleErrors, server } = await openApp();
  try {
    await goalWithMoney(page);
    await page.locator('.savings-goal-card .savings-withdraw').click();
    await page.fill('#savings-amount', '300');
    await page.click('#savings-save');
    await page.waitForFunction(() => document.querySelector('#savings-total strong')?.textContent === '฿700');

    await page.click('#bottom-add-transaction');
    await stubRequestIds(page);
    await page.waitForSelector('#form-savings-field', { state: 'visible' });
    assert.deepEqual(await page.locator('#form-savings-chips button').allTextContents(), ['ประกัน']);
    assert.equal(await page.locator('#form-savings-chips [aria-pressed=true]').count(), 0);
    await page.fill('#form-amount', '500');
    await page.click('#form-savings-chips button');
    assert.equal(await page.locator('#form-savings-note').textContent(), 'เกินยอดที่ถอน ฿200 (ใช้เงินสด)');
    await page.fill('#form-amount', '250');
    assert.equal(await page.locator('#form-savings-note').isHidden(), true);
    await page.fill('#form-amount', '500');

    // Q3: another business has no goals here; Q2: income never uses savings.
    await page.click('#form-business-chips button:has-text("งานฝีมือ")');
    assert.equal(await page.locator('#form-savings-field').isHidden(), true);
    await page.click('#form-business-chips button:has-text("ครัวเรือน")');
    await page.click('#form-type-chips [data-value=income]');
    assert.equal(await page.locator('#form-savings-field').isHidden(), true);
    await page.click('#form-type-chips [data-value=expense]');
    await page.click('#form-savings-chips button');
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/expense-use-savings.png`, fullPage: true });

    await page.locator('#form-category-chips button').first().click();
    await page.click('#form-payment-chips [data-value=cash]');
    await page.click('#form-save');
    await page.waitForSelector('#saved-add-another', { state: 'visible' });
    assert.deepEqual(activeLinks(server), [['withdraw', 30000], ['cash', 20000]]);
    assert.deepEqual(consoleErrors, []);
  } finally { await browser.close(); }
});
