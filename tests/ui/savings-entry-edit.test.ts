import assert from 'node:assert/strict';
import test from 'node:test';
import type { Page } from 'playwright';
import { openApp } from '../helpers/live-page.ts';
import type { Intercept, LiveServer } from '../helpers/live-page.ts';

// P9-M6: pressing a passbook row opens it in the entry form to change or delete it (docs/25 25.13.6), at 390px.
const phone = { viewport: { width: 390, height: 844 } };

function seed(server: LiveServer) {
  const goalId = (server.createSavingsGoal({ businessId: 'household', name: 'บ้าน', requestId: '44444444-4444-4444-8444-000000000001' }) as ApiSuccess<{ id: string }>).data.id;
  server.createSavingsGoal({ businessId: 'household', name: 'รถ', requestId: '44444444-4444-4444-8444-000000000002' });
  server.createSavingsEntry({ kind: 'deposit', goalId, amountSatang: 100000, date: '2026-10-10', note: 'เงินเดือน', requestId: '44444444-4444-4444-8444-000000000003' });
  // Old data (M3): a withdrawal saved with its expense and their link.
  const withdrawId = (server.createSavingsEntry({ kind: 'withdraw', goalId, amountSatang: 40000, date: '2026-10-11', note: '', requestId: '44444444-4444-4444-8444-000000000004' }) as ApiSuccess<{ id: string }>).data.id;
  const expenseId = (server.createTransaction({ requestId: '44444444-4444-4444-8444-000000000005', businessId: 'household', type: 'expense', date: '2026-10-11', amount: 300,
    categoryId: 'hh_food', vendor: 'ตลาด', note: '', paymentMethod: 'cash', inputMethod: 'manual' }) as ApiSuccess<{ id: string }>).data.id;
  server.updateRow_('savings', withdrawId, { source: 'expense' });
  server.appendRow_('savings', { id: 'old-link', businessId: 'household', kind: 'link', goalId, date: '2026-10-11', amountSatang: 30000, source: 'expense', withdrawId,
    transactionId: expenseId, createdBy: 'owner@example.com', createdAt: 'x', updatedAt: 'x', status: 'active' });
}

// The fake server runs as the owner; the member sees the same rows with the server's canEdit for someone else's rows.
const asMember: Intercept = (name, args, server) => {
  if (name === 'getBootstrap') {
    const result = JSON.parse(JSON.stringify(server.getBootstrap()));
    result.data.user.role = 'member';
    return result;
  }
  if (name === 'getSavings') {
    const result = JSON.parse(JSON.stringify(server.getSavings(args[0] as SavingsParams)));
    result.data.canManageGoals = false;
    result.data.entries.forEach((item: SavingsEntry) => { item.canEdit = item.createdBy === 'member@example.com'; });
    return result;
  }
  return undefined;
};

async function openPassbook(page: Page) {
  await page.evaluate(() => { let next = 0; crypto.randomUUID = () => `123e4567-e89b-42d3-a456-${String(++next).padStart(12, '0')}` as `${string}-${string}-${string}-${string}-${string}`; });
  await page.click('#business-tabs button:has-text("ครัวเรือน")');
  await page.locator('#bottom-nav [data-screen=savings]').click();
  await page.waitForFunction(() => document.getElementById('status')!.hidden && document.querySelector('.savings-goal-open'));
  await page.locator('.savings-goal-open').first().click();
  await page.waitForSelector('.savings-entries');
}

const rows = (page: Page) => page.evaluate(() => Array.from(document.querySelectorAll('.savings-entry')).map((row) =>
  [row.querySelector('.savings-entry-kind')!.textContent, row.querySelector('.amount')!.textContent, row.querySelector('.savings-entry-amounts small')!.textContent]));
const pressRow = (page: Page, kind: 'deposit' | 'withdraw') => page.locator(`.savings-entry.${kind}`).first().click();

test('a deposit opens as แก้ไขรายการ with its values; kind and goal are locked; saving changes the passbook balances', async () => {
  const { page, browser, consoleErrors } = await openApp({ seed, pageOptions: phone });
  try {
    await openPassbook(page);
    assert.deepEqual(await rows(page), [['ถอน', '−฿400', 'คงเหลือ ฿600'], ['ออม', '+฿1,000', 'คงเหลือ ฿1,000']]);
    await pressRow(page, 'deposit');
    assert.equal(await page.locator('#savings-entry-form h1').textContent(), 'แก้ไขรายการ');
    assert.deepEqual([await page.inputValue('#savings-amount'), await page.inputValue('#savings-date'), await page.inputValue('#savings-note')], ['1000', '2026-10-10', 'เงินเดือน']);
    assert.equal(await page.locator('[data-field=kind] [aria-pressed=true]').textContent(), 'ออม');
    assert.equal(await page.locator('[data-field=goal] [aria-pressed=true]').textContent(), 'บ้าน');
    assert.equal(await page.locator('[data-field=kind] button:enabled, [data-field=goal] button:enabled').count(), 0);
    assert.equal(await page.locator('#savings-record-expense').count(), 0);
    // A change that leaves the withdrawal without money is refused with the day and the shortfall.
    await page.fill('#savings-amount', '300');
    await page.click('#savings-save');
    await page.waitForSelector('.savings-error');
    assert.equal(await page.locator('.savings-error').textContent(), 'ยอดเงินออมไม่พอ (ขาด ฿100 ณ วันที่ 11/10)');
    await page.fill('#savings-amount', '1500');
    await page.click('#savings-save');
    await page.waitForSelector('.savings-entries');
    assert.deepEqual(await rows(page), [['ถอน', '−฿400', 'คงเหลือ ฿1,100'], ['ออม', '+฿1,500', 'คงเหลือ ฿1,500']]);
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    assert.ok(width <= 390, `no sideways scroll at 390px (${width})`);
    assert.deepEqual(consoleErrors, []);
  } finally { await browser.close(); }
});

test('an old withdrawal with expenses shows no usage, asks only ลบรายการนี้หรือไม่? inside the form, then the row is gone and the expense stays', async () => {
  const { page, browser, consoleErrors, server } = await openApp({ seed, pageOptions: phone });
  try {
    await openPassbook(page);
    await pressRow(page, 'withdraw');
    assert.equal(await page.locator('.savings-entry-used, .savings-entry-links').count(), 0);
    await page.click('#savings-entry-delete');
    assert.deepEqual(await page.locator('.savings-entry-delete .savings-delete-confirm').allTextContents(),
      ['ลบรายการนี้หรือไม่?']);
    // ยกเลิก closes the question without deleting.
    await page.locator('.savings-entry-delete button:has-text("ยกเลิก")').click();
    assert.equal(await page.locator('#savings-entry-delete').count(), 1);
    await page.click('#savings-entry-delete');
    await page.click('#savings-entry-delete-confirm');
    await page.waitForFunction(() => document.querySelectorAll('.savings-entry').length === 1);
    assert.deepEqual(await rows(page), [['ออม', '+฿1,000', 'คงเหลือ ฿1,000']]);
    const expenses = server.readAll_('transactions').filter((row: TransactionRow) => row.status === 'active' && row.vendor === 'ตลาด');
    assert.equal(expenses.length, 1);
    assert.deepEqual(consoleErrors, []);
  } finally { await browser.close(); }
});

test('a deposit without links asks only ลบรายการนี้หรือไม่? and deleting it is refused when the withdrawal would lack money', async () => {
  const { page, browser, consoleErrors } = await openApp({ seed, pageOptions: phone });
  try {
    await openPassbook(page);
    await pressRow(page, 'deposit');
    await page.click('#savings-entry-delete');
    assert.deepEqual(await page.locator('.savings-entry-delete .savings-delete-confirm').allTextContents(), ['ลบรายการนี้หรือไม่?']);
    await page.click('#savings-entry-delete-confirm');
    await page.waitForSelector('.savings-entry-delete .savings-error');
    assert.equal(await page.locator('.savings-entry-delete .savings-error').textContent(), 'ยอดเงินออมไม่พอ (ขาด ฿400 ณ วันที่ 11/10)');
    assert.deepEqual(consoleErrors, []);
  } finally { await browser.close(); }
});

test('a member cannot open someone else\'s rows', async () => {
  const { page, browser, consoleErrors, calls } = await openApp({ seed, intercept: asMember, pageOptions: phone });
  try {
    await openPassbook(page);
    assert.equal(await page.locator('.savings-entry.editable, .savings-entry[role=button]').count(), 0);
    await pressRow(page, 'deposit');
    await page.waitForTimeout(100);
    assert.equal(await page.locator('#savings-entry-form').count(), 0);
    assert.equal(calls.filter((call) => call.name === 'updateSavingsEntry' || call.name === 'deleteSavingsEntry').length, 0);
    assert.deepEqual(consoleErrors, []);
  } finally { await browser.close(); }
});
