import assert from 'node:assert/strict';
import test from 'node:test';
import type { Page } from 'playwright';
import { openApp } from '../helpers/live-page.ts';
import type { Intercept, LiveServer } from '../helpers/live-page.ts';

// The fake server always runs as the owner, so the member's view is the owner's answers with the member's role
// (the server's own refusal of members is covered in tests/savings-service.test.ts).
const asMember: Intercept = (name, args, server) => {
  if (name === 'getBootstrap') {
    const result = JSON.parse(JSON.stringify(server.getBootstrap()));
    result.data.user.role = 'member';
    return result;
  }
  if (name === 'getSavings') {
    const result = JSON.parse(JSON.stringify(server.getSavings(args[0] as SavingsParams)));
    result.data.canManageGoals = false;
    return result;
  }
  return undefined;
};

// The test page is not a secure context, so crypto.randomUUID is missing there (as the other form tests stub it).
async function stubRequestIds(page: Page) {
  await page.evaluate(() => { let next = Date.now() % 100000000; crypto.randomUUID = () => `123e4567-e89b-42d3-a456-${String(++next).padStart(12, '0')}` as `${string}-${string}-${string}-${string}-${string}`; });
}

async function openSavings(page: Page) {
  await stubRequestIds(page);
  await page.locator('#bottom-nav [data-screen=savings]').click();
  await page.waitForFunction(() => document.getElementById('status')!.hidden && document.getElementById('savings-screen')!.childElementCount > 0);
}

async function createGoal(page: Page, name: string, target = '', due = '') {
  await page.click('#savings-new-goal');
  await page.fill('#savings-goal-name', name);
  if (target) await page.fill('#savings-goal-target', target);
  if (due) await page.fill('#savings-goal-due', due);
  await page.click('#savings-goal-save');
  await page.waitForFunction((goal) => Array.from(document.querySelectorAll('.savings-goal-name')).some((item) => item.textContent === goal), name);
}

async function saveEntry(page: Page, amount: string) {
  await page.fill('#savings-amount', amount);
  await page.click('#savings-save');
}

const homeSummary = (page: Page) => page.evaluate(() => ['summary-income', 'summary-expense', 'summary-net'].map((id) => document.getElementById(id)!.textContent));

test('the ออมเงิน tab sits before สรุป and shows goals, deposits, withdrawals and the passbook', async () => {
  const { page, browser, consoleErrors, server } = await openApp();
  try {
    const labels = await page.evaluate(() => Array.from(document.querySelectorAll('#bottom-nav button')).map((button) => button.textContent));
    assert.deepEqual(labels, ['หน้าหลัก', 'รายการ', '＋ เพิ่ม', 'เงินออม', 'สรุป']);
    const before = await homeSummary(page);
    await page.click('#business-tabs button:has-text("ครัวเรือน")');
    await openSavings(page);
    assert.equal(await page.locator('#savings-total strong').textContent(), '฿0');
    await createGoal(page, 'เที่ยว', '10000', '2027-01-31');
    await createGoal(page, 'ฉุกเฉิน');

    // Deposit from the first card: the form starts on that goal, only the amount is needed.
    await page.locator('.savings-goal-card').first().locator('.savings-deposit').click();
    assert.equal(await page.locator('[data-field=goal] [aria-pressed=true]').textContent(), 'เที่ยว');
    assert.equal(await page.locator('[data-field=kind] [aria-pressed=true]').textContent(), 'ออม');
    await saveEntry(page, '2500');
    await page.waitForFunction(() => document.querySelector('#savings-total strong')?.textContent === '฿2,500');
    const card = page.locator('.savings-goal-card').first();
    assert.equal(await card.locator('.savings-goal-amount').textContent(), '฿2,500 / ฿10,000');
    assert.equal(await card.locator('.savings-goal-pct').textContent(), 'สำเร็จ 25%');
    assert.equal(await card.locator('.savings-progress').getAttribute('aria-valuenow'), '25');
    assert.equal(await card.locator('.savings-goal-due').textContent(), 'เหลืออีก 4 เดือน · ต้องออมเดือนละ ฿1,875');
    assert.equal(await page.locator('.savings-goal-card').nth(1).locator('.savings-goal-amount').textContent(), 'ออมแล้ว ฿0');

    // A withdrawal over the balance is stopped before it is sent.
    await card.locator('.savings-withdraw').click();
    await saveEntry(page, '3000');
    assert.equal(await page.locator('.savings-error').textContent(), 'ยอดเงินออมไม่พอ');
    await saveEntry(page, '500');
    await page.waitForFunction(() => document.querySelector('#savings-total strong')?.textContent === '฿2,000');

    // The passbook lists the rows newest first with the balance after each.
    await page.locator('.savings-goal-card').first().locator('.savings-goal-open').click();
    const rows = await page.locator('.savings-entry').evaluateAll((items) => items.map((item) => [item.querySelector('.savings-entry-kind')!.textContent, item.querySelector('.amount')!.textContent, item.querySelector('.savings-entry-amounts small')!.textContent]));
    assert.deepEqual(rows, [['ถอน', '−฿500', 'คงเหลือ ฿2,000'], ['ออม', '+฿2,500', 'คงเหลือ ฿2,500']]);

    // Deleting a goal with money left returns it to cash, after a confirmation on the page.
    await page.click('.savings-delete button');
    assert.equal(await page.locator('.savings-delete-confirm').textContent(), 'ยอดคงเหลือ ฿2,000 จะคืนเป็นเงินสด ลบเป้าหมายนี้หรือไม่');
    await page.click('#savings-delete-confirm');
    await page.waitForFunction(() => document.querySelectorAll('.savings-goal-card').length === 1);
    assert.equal(await page.locator('#savings-total strong').textContent(), '฿0');
    const close = server.readAll_('savings').find((row) => row.source === 'goal_close')!;
    assert.equal(close.amountSatang, 200000);

    // Home shows the same numbers as before.
    await page.locator('#bottom-nav [data-screen=dashboard]').click();
    await page.click('#business-tabs button:has-text("ทั้งหมด")');
    await page.waitForFunction(() => document.getElementById('status')!.hidden);
    assert.deepEqual(await homeSummary(page), before);
    if (process.env.SHOT_DIR) {
      await openSavings(page);
      await page.screenshot({ path: `${process.env.SHOT_DIR}/savings-list.png`, fullPage: true });
    }
    assert.deepEqual(consoleErrors, []);
  } finally { await browser.close(); }
});

test('a member deposits and withdraws but cannot create or delete goals', async () => {
  const { page, browser, consoleErrors } = await openApp({
    intercept: asMember,
    seed: (server) => { server.createSavingsGoal({ businessId: 'household', name: 'บ้าน', requestId: '22222222-2222-4222-8222-222222222222' }); }
  });
  try {
    await openSavings(page);
    assert.equal(await page.locator('#savings-new-goal').count(), 0);
    // With one goal the form does not ask which.
    await page.locator('.savings-deposit').click();
    assert.equal(await page.locator('[data-field=goal]').count(), 0);
    await saveEntry(page, '100');
    await page.waitForFunction(() => document.querySelector('#savings-total strong')?.textContent === '฿100');
    await page.locator('.savings-goal-open').click();
    assert.equal(await page.locator('.savings-delete').count(), 0);
    assert.deepEqual(consoleErrors, []);
  } finally { await browser.close(); }
});

const withoutSavingsSheet = (server: LiveServer) => { const spreadsheet = server.dataSpreadsheet_() as unknown as { sheets: { name: string }[] }; spreadsheet.sheets = spreadsheet.sheets.filter((sheet) => sheet.name !== 'savings'); };

// P5: the owner is told to run runEnsureSchema; a member is told to contact the owner.
for (const [role, intercept, expected] of [
  ['owner', undefined, 'ต้องอัปเดตโครงสร้างข้อมูลก่อนใช้งาน กรุณารัน runEnsureSchema ในตัวแก้ไข Apps Script หนึ่งครั้ง (หรือรัน setupOpenPockets อีกครั้ง)'],
  ['member', asMember, 'ต้องอัปเดตโครงสร้างข้อมูลก่อนใช้งาน กรุณาติดต่อเจ้าของ']
] as const) {
  test(`without the savings sheet the tab asks the ${role} for the schema update and home still works`, async () => {
    const { page, browser, consoleErrors } = await openApp({ intercept, seed: withoutSavingsSheet });
    try {
      assert.notEqual(await page.locator('#summary-income').textContent(), '');
      await openSavings(page);
      assert.equal(await page.locator('#savings-screen').textContent(), expected);
      assert.deepEqual(consoleErrors, []);
    } finally { await browser.close(); }
  });
}

// P9-M2: home balances (K8), the opening cash of a business (K3) and the three savings rows of สรุป.
const homeBalances = (page: Page) => page.evaluate(() => ['balance-cash', 'balance-savings'].map((id) => document.querySelector(`#${id} strong`)?.textContent || ''));

test('home shows cash and savings; the opening cash in บัญชี settings moves cash only', async () => {
  const { page, browser, consoleErrors, server } = await openApp({
    seed: (server) => {
      const id = server.createSavingsGoal({ businessId: 'household', name: 'บ้าน', requestId: '33333333-3333-4333-8333-333333333333' });
      server.createSavingsEntry({ kind: 'deposit', goalId: (id as ApiSuccess<{ id: string }>).data.id, amountSatang: 30000, date: '2026-10-01', note: '', requestId: '33333333-3333-4333-8333-333333333334' });
    }
  });
  try {
    await stubRequestIds(page);
    const expected = (server.getDashboard({ businessId: 'ALL', range: 'day', anchorDate: '2026-10-13' }) as ApiSuccess<Dashboard>).data.balances;
    const money = (satang: number) => page.evaluate((value) => formatMoney(value / 100), satang);
    await page.waitForFunction(() => !!document.querySelector('#balance-cash strong'));
    assert.deepEqual(await homeBalances(page), [await money(expected.cashSatang), '฿300']);
    assert.match(await page.locator('.dashboard-period-savings').textContent() || '', /^ออมในช่วงนี้ ฿/);

    await page.locator('#settings-gear').click();
    await page.click('[data-settings-target=businesses]');
    const form = page.locator('.business-opening-cash[data-business-id=household]');
    await form.waitFor();
    assert.equal(await form.locator('label').textContent(), 'เงินสดเริ่มต้น (ไม่บังคับ)');
    await form.locator('input').fill('1000');
    await form.locator('button').click();
    const opening = () => server.readAll_('savings').find((row) => row.kind === 'opening');
    for (let tries = 0; !opening() && tries < 100; tries++) await page.waitForTimeout(20);
    assert.equal(opening()!.amountSatang, 100000);

    await page.locator('#bottom-nav [data-screen=dashboard]').click();
    await page.waitForFunction((text) => document.querySelector('#balance-cash strong')?.textContent === text, await money(expected.cashSatang + 100000));
    assert.equal((await homeBalances(page))[1], '฿300');
    assert.deepEqual(consoleErrors, []);
  } finally { await browser.close(); }
});

test('สรุป adds savings in, out and after savings to รวม and แยกตามบัญชี, and notes them under payments', async () => {
  const { page, browser, consoleErrors } = await openApp();
  try {
    await page.locator('#bottom-nav [data-screen=profit]').click();
    await page.waitForFunction(() => document.getElementById('status')!.hidden);
    const rows = (selector: string) => page.locator(selector).evaluateAll((items) => items.map((item) => Array.from(item.querySelectorAll('.profit-row')).map((row) => [row.children[0].textContent, row.children[1].textContent])));
    await page.evaluate(() => {
      appState.profitView = 'summary';
      // The view buttons draw appState.profitData again, so the test data goes there too.
      appState.profitData = { period: { month: '2026-10', label: 'ตุลาคม 2026' }, columns: [{ businessId: 'a', nameTh: 'ก' }, { businessId: 'b', nameTh: 'ข' }], income: [], expense: [],
        totals: { income: [1000, 300], expense: [100, 0], net: [900, 300] }, savings: { deposit: [200, 100], withdraw: [50, 0], afterSavings: [750, 200] },
        byPayment: [{ method: 'cash', income: 1300, expense: 100, net: 1200, count: 3, expenseRatio: 1 }] };
      renderProfitLoss(appState.profitData);
    });
    assert.deepEqual(await rows('#profit-table > .profit-savings-rows'), [[['เข้าเงินออม', '฿300'], ['ถอนเงินออม', '฿50'], ['คงเหลือหลังออม', '฿950']]]);
    await page.click('[data-profit-view=businesses]');
    assert.deepEqual(await rows('.profit-business-card .profit-savings-rows'), [
      [['เข้าเงินออม', '฿200'], ['ถอนเงินออม', '฿50'], ['คงเหลือหลังออม', '฿750']],
      [['เข้าเงินออม', '฿100'], ['ถอนเงินออม', '฿0'], ['คงเหลือหลังออม', '฿200']]]);
    await page.click('[data-profit-view=payments]');
    assert.equal(await page.locator('.profit-savings-rows').count(), 0);
    assert.equal(await page.locator('.profit-payment-note').textContent(), 'ไม่รวมการออมเงิน');
    assert.deepEqual(consoleErrors, []);
  } finally { await browser.close(); }
});

// P5: the savings words come from the i18n dictionaries, so the screen follows the app language.
test('in English the savings screen and the ใช้เงินออม field use the English dictionary', async () => {
  const { page, browser, consoleErrors } = await openApp();
  try {
    await page.evaluate(() => setLanguage('en'));
    await openSavings(page);
    assert.equal(await page.locator('#savings-new-goal').textContent(), '＋ New goal');
    await page.click('#savings-new-goal');
    const labels = await page.locator('#savings-screen label').evaluateAll((items) => items.map((item) => item.firstChild && item.firstChild.textContent));
    assert.ok(labels.includes('Goal name'), JSON.stringify(labels));
    assert.equal(await page.locator('#form-savings-field .form-field-label').textContent(), 'Use savings');
    assert.equal(await page.locator('#form-savings-chips').getAttribute('aria-label'), 'Use savings');
    assert.deepEqual(consoleErrors, []);
  } finally {
    await browser.close();
  }
});
