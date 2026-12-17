import assert from 'node:assert/strict';
import test from 'node:test';
import type { Page } from 'playwright';
import { openApp, type LiveServer } from '../helpers/live-page.ts';

// docs/23 stage 2: in English and Japanese no Thai is left on the screens. What the user typed (business, category and
// vendor names) is data and stays as it was saved, so those names are taken out before the check. ฿ (U+0E3F) sits in the
// Thai block but is the currency symbol of the THB setting, which docs/23 23.7 keeps in every language.
const THAI = /[\u0E00-\u0E3E\u0E40-\u0E7F]/;

async function visibleText(page: Page, userData: string[]) {
  const text = await page.evaluate(() => {
    const parts = [document.body.innerText];
    document.querySelectorAll('[aria-label],[placeholder],[title],[alt]').forEach((element) => {
      const box = (element as HTMLElement).getBoundingClientRect();
      if (!box.width && !box.height) return;
      ['aria-label', 'placeholder', 'title', 'alt'].forEach((name) => { const value = element.getAttribute(name); if (value) parts.push(value); });
    });
    document.querySelectorAll('select').forEach((select) => { if ((select as HTMLElement).offsetParent) Array.from(select.options).forEach((option) => parts.push(option.text)); });
    // Each language is offered in its own name (English / ไทย / 日本語), so ไทย stays in the language select.
    return parts.join('\n').split('\n').filter((line) => line.trim() !== 'ไทย').join('\n');
  });
  return userData.reduce((rest, name) => rest.split(name).join(''), text);
}

function userDataOf(server: LiveServer) {
  const rows = [...server.readAll_('businesses'), ...server.readAll_('categories'), ...server.readAll_('transactions')] as unknown as Record<string, unknown>[];
  // Business and category names show name_en in en and ja, so only names without one (typed by the owner) are data here.
  return rows.flatMap((row) => [row.nameEn ? '' : row.nameTh, row.vendor].map((value) => String(value || ''))).filter((value) => THAI.test(value)).sort((a, b) => b.length - a.length);
}

async function assertNoThai(page: Page, userData: string[], where: string) {
  const text = await visibleText(page, userData);
  const line = text.split('\n').find((item) => THAI.test(item));
  assert.equal(line, undefined, where + ': ' + line);
}

async function goTo(page: Page, screen: string) {
  await page.locator(`#bottom-nav [data-screen=${screen}]`).click();
  await page.waitForFunction(() => document.getElementById('status')!.hidden);
  await page.waitForTimeout(150);
}

for (const [language, home] of [['en', 'Home'], ['ja', 'ホーム']] as const) {
  test(`the ${language} screens show no Thai apart from user data`, async () => {
    const { page, browser, server, consoleErrors } = await openApp({ seed: (live) => live.saveAppLanguage_(language) });
    try {
      const userData = userDataOf(server);
      assert.equal(await page.locator('#bottom-nav [data-screen=dashboard]').textContent(), home);
      assert.equal(await page.evaluate(() => document.documentElement.lang), language);
      await page.waitForFunction(() => !document.getElementById('dashboard')!.hidden);
      await assertNoThai(page, userData, 'home');
      for (const screen of ['transactions', 'savings', 'profit']) { await goTo(page, screen); await assertNoThai(page, userData, screen); }
      await page.click('#settings-gear');
      await page.waitForFunction(() => document.querySelector('#general-currency option'));
      for (const target of await page.locator('[data-settings-target]').evaluateAll((items) => items.map((item) => item.getAttribute('data-settings-target')!))) {
        await page.click(`[data-settings-target=${target}]`);
        await assertNoThai(page, userData, 'settings ' + target);
      }
      await goTo(page, 'dashboard');
      // The test page is not a secure context, so crypto.randomUUID is missing there (as the other form tests stub it).
      await page.evaluate(() => { crypto.randomUUID = () => '123e4567-e89b-42d3-a456-426614174000'; });
      await page.click('#bottom-add-transaction');
      await page.waitForFunction(() => document.getElementById('app')!.dataset.screen === 'form');
      await assertNoThai(page, userData, 'expense form');
      assert.deepEqual(consoleErrors, []);
    } finally { await browser.close(); }
  });
}

test('the owner switches the language in ทั่วไป: the menus change at once and the choice is saved', async () => {
  const { page, browser, server, consoleErrors } = await openApp();
  try {
    assert.equal(await page.locator('#bottom-nav [data-screen=dashboard]').textContent(), 'หน้าหลัก');
    await page.click('#settings-gear');
    await page.waitForFunction(() => document.querySelector('#general-currency option'));
    // No language row: the select shows ไทย, as the screen is.
    assert.equal(await page.locator('#general-language').inputValue(), 'th');
    await page.selectOption('#general-language', 'en');
    await page.click('#general-settings-save');
    // Saved shows once the settings lists are built again in the new language.
    await page.waitForFunction(() => document.getElementById('general-settings-status')!.textContent === 'Saved');
    assert.equal(await page.locator('#bottom-nav [data-screen=dashboard]').textContent(), 'Home');
    assert.deepEqual(server.readAll_('settings').filter((row) => row.key === 'language').map((row) => row.value), ['en']);
    assert.equal(await page.locator('[data-settings-target=general]').textContent(), 'General');
    assert.equal(await page.locator('#general-language').inputValue(), 'en');
    await page.selectOption('#general-language', 'th');
    await page.click('#general-settings-save');
    await page.waitForFunction(() => document.getElementById('general-settings-status')!.textContent === 'บันทึกแล้ว');
    assert.equal(await page.locator('#bottom-nav [data-screen=dashboard]').textContent(), 'หน้าหลัก');
    assert.deepEqual(consoleErrors, []);
  } finally { await browser.close(); }
});

test('a language picked while the settings are still loading is kept and saved', async () => {
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  let hold = false;
  const { page, browser, server, consoleErrors } = await openApp({ intercept: async (name, args, live) => {
    if (name !== 'getAdminData' || !hold) return undefined;
    await held;
    return live.getAdminData(...(args as []));
  } });
  try {
    await page.click('#settings-gear');
    await page.waitForFunction(() => document.querySelector('#general-currency option'));
    hold = true;
    await page.evaluate(() => { void loadSettings(); });
    await page.selectOption('#general-language', 'ja');
    release();
    await page.waitForTimeout(200);
    assert.equal(await page.locator('#general-language').inputValue(), 'ja');
    await page.click('#general-settings-save');
    await page.waitForFunction(() => document.getElementById('general-settings-status')!.textContent === '保存しました');
    assert.deepEqual(server.readAll_('settings').filter((row) => row.key === 'language').map((row) => row.value), ['ja']);
    assert.deepEqual(consoleErrors, []);
  } finally { await browser.close(); }
});

test('business and category names follow the language, and a name without English stays as typed', async () => {
  const { page, browser, consoleErrors } = await openApp({ seed: (live) => {
    live.saveAppLanguage_('en');
    live.appendRow_('categories', { id: 'household_own', businessId: 'household', type: 'expense', nameTh: 'ค่าขนมแมว', nameEn: '', keywords: '', sortOrder: 99, active: true });
  } });
  try {
    await page.waitForFunction(() => !document.getElementById('dashboard')!.hidden);
    assert.ok((await page.locator('#business-tabs').innerText()).includes('Household'));
    await page.evaluate(() => { crypto.randomUUID = () => '123e4567-e89b-42d3-a456-426614174000'; });
    await page.click('#bottom-add-transaction');
    await page.waitForFunction(() => document.getElementById('app')!.dataset.screen === 'form');
    const business = await page.locator('#form-business option').allTextContents();
    assert.ok(business.includes('Household') && !business.includes('ครัวเรือน'), business.join(','));
    const categories = await page.locator('#form-category option').allTextContents();
    assert.ok(categories.includes('Food & drink') && !categories.includes('อาหารและเครื่องดื่ม'), categories.join(','));
    assert.ok(categories.includes('ค่าขนมแมว'), 'a name without English falls back to the Thai one');
    assert.deepEqual(consoleErrors, []);
  } finally { await browser.close(); }
});
