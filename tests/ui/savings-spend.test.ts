import assert from 'node:assert/strict';
import test from 'node:test';
import type { Page } from 'playwright';
import { openApp } from '../helpers/live-page.ts';

// P9-M7 at 390px (docs/25 25.14): ออม｜ถอน｜ใช้จ่าย on the goal card, ใช้จ่าย opening the expense form on that goal with the
// breakdown under it, ถอน as a plain withdrawal, and the expense's withdrawal in the passbook.
const phone = { viewport: { width: 390, height: 844 } };

async function stubRequestIds(page: Page) {
  await page.evaluate(() => { let next = Date.now() % 100000000; crypto.randomUUID = () => `123e4567-e89b-42d3-a456-${String(++next).padStart(12, '0')}` as `${string}-${string}-${string}-${string}-${string}`; });
}

// Household tab, one goal with ฿1,000 saved.
async function goalWithMoney(page: Page) {
  await page.click('#business-tabs button:has-text("ครัวเรือน")');
  await stubRequestIds(page);
  await page.locator('#bottom-nav [data-screen=savings]').click();
  await page.waitForFunction(() => document.getElementById('status')!.hidden && document.getElementById('savings-screen')!.childElementCount > 0);
  await page.click('#savings-new-goal');
  await page.fill('#savings-goal-name', 'ประกัน');
  await page.click('#savings-goal-save');
  await page.waitForSelector('.savings-goal-card');
  await page.locator('.savings-goal-card .savings-deposit').click();
  await page.fill('#savings-amount', '1000');
  await page.click('#savings-save');
  await page.waitForFunction(() => document.querySelector('#savings-total strong')?.textContent === '฿1,000');
}

const spends = (server: { readAll_(name: 'savings'): SavingsRow[] }) => server.readAll_('savings')
  .filter((row) => row.kind === 'withdraw' && row.source === 'spend' && row.status === 'active').map((row) => Number(row.amountSatang));

test('the card has ออม｜ถอน｜ใช้จ่าย and ถอน is only a withdrawal (no บันทึกเป็นรายจ่ายด้วย)', async () => {
  const { page, browser, consoleErrors } = await openApp({ pageOptions: phone });
  try {
    await goalWithMoney(page);
    assert.deepEqual(await page.locator('.savings-goal-card .savings-goal-actions button').allTextContents(), ['ออม', 'ถอน', 'ใช้จ่าย']);
    await page.locator('.savings-goal-card .savings-withdraw').click();
    assert.equal(await page.locator('#savings-record-expense').count(), 0);
    assert.equal(await page.locator('.savings-expenses').count(), 0);
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    assert.ok(width <= 390, `no sideways scroll at 390px (${width})`);
    assert.deepEqual(consoleErrors, []);
  } finally { await browser.close(); }
});

test('ใช้จ่าย opens the expense form on the goal with the breakdown; saving withdraws what the goal has and the rest is cash', async () => {
  const { page, browser, consoleErrors, server } = await openApp({ pageOptions: phone });
  try {
    await goalWithMoney(page);
    await page.locator('.savings-goal-card .savings-spend').click();
    await page.waitForSelector('#form-savings-chips [aria-pressed=true]');
    assert.equal(await page.locator('#form-title').textContent(), 'เพิ่มรายการ');
    assert.equal(await page.locator('#form-savings-chips [aria-pressed=true]').textContent(), 'ประกัน');
    assert.equal(await page.inputValue('#form-business'), 'household');
    assert.equal(await page.inputValue('#form-type'), 'expense');
    await page.fill('#form-amount', '400');
    assert.equal(await page.locator('#form-savings-note').textContent(), 'จากเงินออม ฿400');
    await page.fill('#form-amount', '1500');
    assert.equal(await page.locator('#form-savings-note').textContent(), 'จากเงินออม ฿1,000 · เงินสด ฿500');
    // Income never uses savings (Q2).
    await page.click('#form-type-chips [data-value=income]');
    assert.equal(await page.locator('#form-savings-field').isHidden(), true);
    await page.click('#form-type-chips [data-value=expense]');
    await page.click('#form-savings-chips button');
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/m7-spend-breakdown.png`, fullPage: true });
    await stubRequestIds(page);
    await page.fill('#form-vendor', 'Test ร้านยา');
    await page.locator('#form-category-chips button').first().click();
    await page.click('#form-payment-chips [data-value=cash]');
    await page.click('#form-save');
    await page.waitForSelector('#saved-add-another', { state: 'visible' });
    assert.deepEqual(spends(server), [100000]);
    assert.equal(server.readAll_('savings').filter((row: SavingsRow) => row.kind === 'link').length, 0);
    assert.deepEqual(consoleErrors, []);
  } finally { await browser.close(); }
});

test('the passbook shows the expense on its withdrawal, opens it, and deleting the withdrawal keeps the expense; ยกเลิก/ลบ stay above the menu', async () => {
  const { page, browser, consoleErrors, server } = await openApp({ pageOptions: phone });
  try {
    await goalWithMoney(page);
    await page.locator('.savings-goal-card .savings-spend').click();
    await page.waitForSelector('#form-savings-chips [aria-pressed=true]');
    await stubRequestIds(page);
    await page.fill('#form-amount', '300');
    await page.fill('#form-vendor', 'Test ตลาด');
    await page.locator('#form-category-chips button').first().click();
    await page.click('#form-payment-chips [data-value=cash]');
    await page.click('#form-save');
    await page.waitForSelector('#saved-add-another', { state: 'visible' });
    await page.locator('#bottom-nav [data-screen=savings]').click();
    await page.waitForSelector('.savings-goal-open');
    await page.locator('.savings-goal-open').first().click();
    await page.waitForSelector('.savings-entry.withdraw');
    const row = page.locator('.savings-entry.withdraw');
    assert.match(await row.innerText(), /ถอน\s*ใช้จ่าย/);
    assert.match(await row.innerText(), /Test ตลาด/);
    assert.equal(await page.locator('.savings-entry-links, .savings-entry-used').count(), 0);
    await row.click();
    assert.equal(await page.locator('#savings-amount').isDisabled(), true);
    assert.equal(await page.locator('#savings-date').isDisabled(), true);
    assert.equal(await page.locator('.savings-spend-note small').textContent(), 'แก้ไขจำนวนเงินได้ที่รายการรายจ่าย');
    await page.click('#savings-entry-delete');
    assert.deepEqual(await page.locator('.savings-entry-delete .savings-delete-confirm').allTextContents(),
      ['รายจ่ายนี้จะนับเป็นการจ่ายด้วยเงินสดทั้งหมด', 'ลบรายการนี้หรือไม่?']);
    await page.waitForTimeout(100);
    const clear = await page.evaluate(() => {
      const nav = document.getElementById('bottom-nav')!.getBoundingClientRect();
      return Array.from(document.querySelectorAll('.savings-entry-delete .form-actions button')).map((button) => {
        const box = button.getBoundingClientRect();
        return box.top >= 0 && box.bottom <= nav.top;
      });
    });
    assert.deepEqual(clear, [true, true]);
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/m7-delete-confirm.png` });
    await page.locator('.savings-entry-delete button:has-text("ยกเลิก")').click();
    // เปิดรายจ่าย opens the expense itself.
    await page.click('#savings-open-expense');
    await page.waitForFunction(() => (document.getElementById('form-title')?.textContent === 'แก้ไขรายการ') && !document.getElementById('transaction-form')!.closest('[hidden]'));
    assert.equal(await page.inputValue('#form-vendor'), 'Test ตลาด');
    await page.waitForSelector('#form-savings-chips [aria-pressed=true]');
    // Delete the withdrawal from the passbook: the expense stays, paid in cash.
    await page.locator('#bottom-nav [data-screen=savings]').click();
    await page.waitForSelector('.savings-goal-open');
    await page.locator('.savings-goal-open').first().click();
    await page.locator('.savings-entry.withdraw').click();
    await page.click('#savings-entry-delete');
    await page.click('#savings-entry-delete-confirm');
    await page.waitForSelector('.savings-entries');
    await page.waitForFunction(() => document.querySelectorAll('.savings-entry.withdraw').length === 0);
    assert.deepEqual(spends(server), []);
    assert.equal(server.readAll_('transactions').filter((item: TransactionRow) => item.status === 'active' && item.vendor === 'Test ตลาด').length, 1);
    assert.deepEqual(consoleErrors, []);
  } finally { await browser.close(); }
});

// OpenPockets: the new words come from the i18n dictionaries, so in English the card and the breakdown are English.
test('in English the goal card says Save｜Withdraw｜Spend and the breakdown is English', async () => {
  const { page, browser, consoleErrors } = await openApp({ pageOptions: phone });
  try {
    await page.evaluate(() => setLanguage('en'));
    await goalWithMoney(page);
    assert.deepEqual(await page.locator('.savings-goal-card .savings-goal-actions button').allTextContents(), ['Save', 'Withdraw', 'Spend']);
    await page.locator('.savings-goal-card .savings-spend').click();
    await page.waitForSelector('#form-savings-chips [aria-pressed=true]');
    await page.fill('#form-amount', '1500');
    assert.equal(await page.locator('#form-savings-note').textContent(), 'From savings ฿1,000 · Cash ฿500');
    assert.deepEqual(consoleErrors, []);
  } finally { await browser.close(); }
});
