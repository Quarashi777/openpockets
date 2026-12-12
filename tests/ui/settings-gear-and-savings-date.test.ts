import assert from 'node:assert/strict';
import test from 'node:test';
import type { Page } from 'playwright';
import { openApp } from '../helpers/live-page.ts';
import type { Intercept } from '../helpers/live-page.ts';

const IPHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };

async function stubRequestIds(page: Page) {
  await page.evaluate(() => { let next = Date.now() % 100000000; crypto.randomUUID = () => `123e4567-e89b-42d3-a456-${String(++next).padStart(12, '0')}` as `${string}-${string}-${string}-${string}-${string}`; });
}

const pressed = (page: Page) => page.evaluate(() => ['.savings-date-today', '.savings-date-yesterday'].map((selector) => document.querySelector(selector)!.getAttribute('aria-pressed')));

test('the savings date chips mark the chosen day like the transaction form, and typing a date clears them', async () => {
  const { page, browser } = await openApp({ pageOptions: IPHONE });
  try {
    await stubRequestIds(page);
    await page.locator('#bottom-nav [data-screen=savings]').click();
    await page.click('#savings-new-goal');
    await page.fill('#savings-goal-name', 'เที่ยว');
    await page.click('#savings-goal-save');
    await page.locator('.savings-deposit').first().click();
    const chips = page.locator('#savings-entry-form .date-choice .choice-chip');
    assert.equal(await chips.count(), 2);
    assert.deepEqual(await pressed(page), ['true', 'false']);
    await page.click('.savings-date-yesterday');
    assert.deepEqual(await pressed(page), ['false', 'true']);
    const yesterday = await page.evaluate(() => yesterdayOf(todayInAppTimezone()));
    assert.equal(await page.inputValue('#savings-date'), yesterday);
    // The pressed chip looks like the transaction form's pressed chip.
    const look = await page.evaluate(() => { const style = getComputedStyle(document.querySelector('.savings-date-yesterday')!); return { bg: style.backgroundColor, color: style.color }; });
    assert.equal(look.color, 'rgb(255, 255, 255)');
    assert.notEqual(look.bg, 'rgba(0, 0, 0, 0)');
    await page.fill('#savings-date', '2026-01-05');
    assert.deepEqual(await pressed(page), ['false', 'false']);
    await page.click('.savings-date-today');
    assert.deepEqual(await pressed(page), ['true', 'false']);
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/savings-date-chips-390.png`, fullPage: true });
  } finally { await browser.close(); }
});

test('five bottom tabs, the gear opens settings and shows it is selected, other tabs leave it, all fitting 390px', async () => {
  const { page, browser } = await openApp({ pageOptions: IPHONE });
  try {
    const labels = await page.evaluate(() => Array.from(document.querySelectorAll('#bottom-nav button')).map((button) => button.textContent));
    assert.deepEqual(labels, ['หน้าหลัก', 'รายการ', '＋ เพิ่ม', 'เงินออม', 'สรุป']);
    const gear = page.locator('#settings-gear');
    assert.equal(await gear.getAttribute('aria-label'), 'ตั้งค่า');
    assert.equal(await gear.getAttribute('aria-current'), null);
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/gear-home-390.png` });
    await gear.click();
    await page.waitForFunction(() => !document.getElementById('settings-screen')!.hidden);
    assert.equal(await gear.getAttribute('aria-current'), 'page');
    assert.equal(await page.locator('#bottom-nav [aria-current=page]').count(), 0);
    const layout = await page.evaluate(() => {
      const box = (element: Element) => element.getBoundingClientRect();
      const gearBox = box(document.getElementById('settings-gear')!);
      const nameBox = box(document.getElementById('user-name')!);
      const brandBox = box(document.querySelector('.brand')!);
      const buttons = Array.from(document.querySelectorAll('#bottom-nav button')).map(box);
      return {
        gear: { w: gearBox.width, h: gearBox.height, right: gearBox.right }, width: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth,
        nameBeforeGear: nameBox.right <= gearBox.left + 0.5, brandBeforeName: brandBox.right <= nameBox.left + 0.5,
        oneRow: buttons.every((item) => Math.abs(item.top - buttons[0].top) < 20), inside: buttons.every((item) => item.left >= 0 && item.right <= document.documentElement.clientWidth + 0.5)
      };
    });
    assert.ok(layout.gear.w >= 44 && layout.gear.h >= 44, JSON.stringify(layout));
    assert.ok(layout.gear.right <= layout.width, JSON.stringify(layout));
    assert.equal(layout.scroll, layout.width);
    assert.ok(layout.nameBeforeGear && layout.brandBeforeName && layout.oneRow && layout.inside, JSON.stringify(layout));
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/gear-settings-390.png` });
    await page.locator('#bottom-nav [data-screen=dashboard]').click();
    assert.equal(await page.locator('#settings-screen').isHidden(), true);
    assert.equal(await gear.getAttribute('aria-current'), null);
    assert.equal(await page.locator('#bottom-nav [data-screen=dashboard]').getAttribute('aria-current'), 'page');
  } finally { await browser.close(); }
});

test('a member gets no gear, as settings stays owner only', async () => {
  const asMember: Intercept = (name, args, server) => {
    if (name !== 'getBootstrap') return undefined;
    const result = JSON.parse(JSON.stringify(server.getBootstrap()));
    result.data.user.role = 'member';
    return result;
  };
  const { page, browser } = await openApp({ intercept: asMember, pageOptions: IPHONE });
  try {
    assert.equal(await page.locator('#settings-gear').isHidden(), true);
    assert.equal(await page.locator('#bottom-nav button').count(), 5);
  } finally { await browser.close(); }
});

test('switching ออม/ถอน or the goal keeps the typed amount, date and note', async () => {
  const { page, browser } = await openApp({ pageOptions: IPHONE });
  try {
    await stubRequestIds(page);
    await page.locator('#bottom-nav [data-screen=savings]').click();
    for (const name of ['เที่ยว', 'ฉุกเฉิน']) {
      await page.click('#savings-new-goal');
      await page.fill('#savings-goal-name', name);
      await page.click('#savings-goal-save');
      await page.waitForFunction((goal) => Array.from(document.querySelectorAll('.savings-goal-name')).some((item) => item.textContent === goal), name);
    }
    await page.locator('.savings-deposit').first().click();
    await page.fill('#savings-amount', '1234');
    await page.click('.savings-date-yesterday');
    await page.fill('#savings-note', 'ค่าเทอม');
    const typed = () => page.evaluate(() => ['savings-amount', 'savings-date', 'savings-note'].map((id) => (document.getElementById(id) as HTMLInputElement).value));
    const before = await typed();
    await page.click('[data-field=kind] [data-value=withdraw]');
    assert.equal(await page.locator('[data-field=kind] [aria-pressed=true]').getAttribute('data-value'), 'withdraw');
    assert.deepEqual(await typed(), before);
    await page.locator('[data-field=goal] .choice-chip').nth(1).click();
    assert.match(await page.locator('[data-field=goal] [aria-pressed=true]').textContent() || '', /ฉุกเฉิน$/);
    assert.deepEqual(await typed(), before);
    assert.deepEqual(await pressed(page), ['false', 'true']);
    // A new form still starts empty on today.
    await page.click('#savings-entry-form .form-actions button:not(#savings-save)');
    await page.locator('.savings-deposit').first().click();
    const today = await page.evaluate(() => todayInAppTimezone());
    assert.deepEqual(await typed(), ['', today, '']);
  } finally { await browser.close(); }
});

test('the bottom tabs use about 14px text that fits 390px without wrapping or overflow', async () => {
  const { page, browser } = await openApp({ pageOptions: IPHONE });
  try {
    const tabs = await page.evaluate(() => Array.from(document.querySelectorAll('#bottom-nav button')).map((button) => {
      const box = button.getBoundingClientRect();
      const style = getComputedStyle(button);
      return { size: parseFloat(style.fontSize), height: box.height, width: box.width, fits: button.scrollWidth <= button.clientWidth + 0.5, oneLine: (button as HTMLElement).innerText.indexOf('\n') < 0, left: box.left, right: box.right };
    }));
    const width = await page.evaluate(() => document.documentElement.clientWidth);
    for (const tab of tabs) {
      assert.ok(tab.size >= 14, JSON.stringify(tab));
      assert.ok(tab.height >= 44 && tab.fits && tab.oneLine && tab.left >= 0 && tab.right <= width + 0.5, JSON.stringify(tab));
    }
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/bottom-nav-14px-390.png` });
  } finally { await browser.close(); }
});
