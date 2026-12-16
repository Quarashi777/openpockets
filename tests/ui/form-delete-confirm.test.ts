import assert from 'node:assert/strict';
import test from 'node:test';
import type { Page } from 'playwright';
import { openApp } from '../helpers/live-page.ts';

// P9-M7 /dev fixes at 390px: deleting a transaction asks inside the form (ยกเลิก・ลบ) like the passbook, never with a
// browser dialog, and the question sits above the bottom menu. The goal card keeps ออม｜ถอน｜ใช้จ่าย on one row.
const phone = { viewport: { width: 390, height: 844 } };

async function openFirstTransaction(page: Page) {
  page.on('dialog', (dialog) => { throw new Error('browser dialog shown: ' + dialog.message()); });
  await page.evaluate(() => showScreen('transactions'));
  await page.waitForSelector('#transaction-list .transaction-row');
  await page.locator('#transaction-list .transaction-row').first().click();
  await page.waitForFunction(() => document.getElementById('form-title')?.textContent === 'แก้ไขรายการ' && !document.getElementById('transaction-form')!.closest('[hidden]'));
}

const activeCount = (server: { readAll_(name: 'transactions'): { status: string }[] }) => server.readAll_('transactions').filter((row) => row.status === 'active').length;

test('ลบรายการ asks inside the form; ยกเลิก keeps the row, ลบ deletes it, and the question is above the bottom menu', async () => {
  const { page, browser, consoleErrors, server } = await openApp({ pageOptions: phone });
  try {
    await openFirstTransaction(page);
    const before = activeCount(server);
    assert.ok(await page.locator('#form-delete-ask').isHidden());
    await page.click('#form-delete');
    await page.waitForSelector('#form-delete-ask:not([hidden])');
    assert.equal(await page.locator('.form-delete-question').textContent(), 'ต้องการลบรายการนี้ใช่หรือไม่?');
    assert.ok(await page.locator('#form-delete').isHidden(), 'ลบรายการ gives way to the question');
    await page.waitForTimeout(50);
    const nav = (await page.locator('#bottom-nav').boundingBox())!;
    for (const id of ['#form-delete-cancel', '#form-delete-confirm']) {
      const box = (await page.locator(id).boundingBox())!;
      assert.ok(box.y + box.height <= nav.y, `${id} is above the bottom menu (${box.y + box.height} > ${nav.y})`);
    }
    await page.click('#form-delete-cancel');
    assert.ok(await page.locator('#form-delete-ask').isHidden());
    assert.ok(await page.locator('#form-delete').isVisible());
    assert.equal(activeCount(server), before);
    await page.click('#form-delete');
    await page.click('#form-delete-confirm');
    await page.waitForFunction(() => !document.getElementById('dashboard-screen')?.closest('[hidden]') && document.getElementById('transaction-form')!.closest('[hidden]'));
    assert.equal(activeCount(server), before - 1);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual(consoleErrors, []);
  } finally { await browser.close(); }
});

test('opening another transaction hides a question left open', async () => {
  const { page, browser } = await openApp({ pageOptions: phone });
  try {
    await openFirstTransaction(page);
    await page.click('#form-delete');
    await page.click('#form-cancel');
    await openFirstTransaction(page);
    assert.ok(await page.locator('#form-delete-ask').isHidden());
  } finally { await browser.close(); }
});

test('ออม｜ถอน｜ใช้จ่าย sit on one row with equal widths at 390px', async () => {
  const { page, browser } = await openApp({ pageOptions: phone });
  try {
    await page.click('#business-tabs button:has-text("ครัวเรือน")');
    await page.evaluate(() => { let next = Date.now() % 100000000; crypto.randomUUID = () => `123e4567-e89b-42d3-a456-${String(++next).padStart(12, '0')}` as `${string}-${string}-${string}-${string}-${string}`; });
    await page.locator('#bottom-nav [data-screen=savings]').click();
    await page.waitForFunction(() => document.getElementById('status')!.hidden && document.getElementById('savings-screen')!.childElementCount > 0);
    await page.click('#savings-new-goal');
    await page.fill('#savings-goal-name', 'ประกัน');
    await page.click('#savings-goal-save');
    await page.waitForSelector('.savings-goal-card');
    const boxes = await page.locator('.savings-goal-card .savings-goal-actions button').evaluateAll((items) => items.map((item) => { const r = item.getBoundingClientRect(); return { y: r.y, width: r.width }; }));
    assert.equal(boxes.length, 3);
    assert.ok(boxes.every((box) => box.y === boxes[0].y), 'one row');
    assert.ok(boxes.every((box) => Math.abs(box.width - boxes[0].width) < 1), 'equal widths');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  } finally { await browser.close(); }
});
