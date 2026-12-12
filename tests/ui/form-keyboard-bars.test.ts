import assert from 'node:assert/strict';
import test from 'node:test';
import '../helpers/playwright-browsers.ts';
import playwright from 'playwright';
import type { Browser } from 'playwright';
import { openApp } from '../helpers/live-page.ts';
import type { Page } from 'playwright';

// FORM_KEYBOARD_ENGINE=webkit runs this on WebKit by hand; CI only installs Chromium.
const browserType = playwright[(process.env.FORM_KEYBOARD_ENGINE || 'chromium') as 'chromium' | 'webkit' | 'firefox'];
const phone = (width = 390, height = 664) => ({ viewport: { width, height }, hasTouch: true, isMobile: true });

async function openForm(pageOptions?: Parameters<Browser['newPage']>[0]) {
  const app = await openApp({ browserType, pageOptions });
  await app.page.waitForFunction(() => typeof dashboardDataLoaded !== 'undefined' && dashboardDataLoaded);
  await app.page.evaluate(() => { crypto.randomUUID = () => '123e4567-e89b-42d3-a456-426614174000'; showManualForm(null); });
  return app;
}
const bars = (page: Page) => page.evaluate(() => ['.form-footer', '.bottom-nav'].map((selector) => getComputedStyle(document.querySelector(selector)!).visibility));
const blur = (page: Page) => page.evaluate(() => (document.activeElement! as HTMLElement).blur());
const SHOWN = ['visible', 'visible'];
// A touched field opens the keyboard, which shortens the visual viewport; the test page has no keyboard, so it is shortened by hand.
async function tapWithKeyboard(page: Page, selector: string) {
  await page.tap(selector);
  const size = page.viewportSize()!;
  if (!(page as Page & { keyboardOut?: boolean }).keyboardOut) { await page.setViewportSize({ width: size.width, height: size.height - 300 }); (page as Page & { keyboardOut?: boolean }).keyboardOut = true; }
  await page.waitForFunction(() => document.getElementById('app')!.classList.contains('form-field-focused') || !document.activeElement || document.activeElement === document.body);
}
const HIDDEN = ['hidden', 'hidden'];

test('on a touch device the bars hide while a field has focus and return in the same place', async () => {
  const { page, browser } = await openForm(phone());
  try {
    const before = await page.locator('#form-save').boundingBox();
    assert.deepEqual(await bars(page), SHOWN);
    for (const id of ['form-amount', 'form-vendor', 'form-note', 'form-date']) {
      await tapWithKeyboard(page, '#' + id);
      assert.deepEqual(await bars(page), HIDDEN, id);
      await blur(page);
      await page.waitForFunction(() => !document.getElementById('app')!.classList.contains('form-field-focused'));
      assert.deepEqual(await bars(page), SHOWN, id);
    }
    await page.setViewportSize({ width: 390, height: 664 });
    await page.evaluate(() => window.scrollTo(0, 0));
    assert.deepEqual(await page.locator('#form-save').boundingBox(), before);
  } finally { await browser.close(); }
});

test('moving between fields never shows the bars', async () => {
  const { page, browser } = await openForm(phone());
  try {
    await page.evaluate(() => {
      window.seen = [];
      const footer = document.querySelector('.form-footer');
      const watch = () => { window.seen.push(getComputedStyle(footer!).visibility); window.watching = requestAnimationFrame(watch); };
    });
    await tapWithKeyboard(page, '#form-amount');
    await page.evaluate(() => {
      const footer = document.querySelector('.form-footer');
      const watch = () => { window.seen.push(getComputedStyle(footer!).visibility); window.watching = requestAnimationFrame(watch); };
      watch();
    });
    for (const id of ['form-vendor', 'form-note', 'form-amount']) {
      await page.focus('#' + id);
      await page.waitForTimeout(150);
    }
    const seen = await page.evaluate(() => { cancelAnimationFrame(window.watching); return window.seen; });
    assert.ok(seen.length > 0);
    assert.deepEqual([...new Set(seen)], ['hidden']);
  } finally { await browser.close(); }
});

test('the last field keeps room below it and losing focus at the very end does not move the page', async () => {
  const { page, browser } = await openForm(phone());
  try {
    await page.tap('#form-note');
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const room = await page.evaluate(() => document.documentElement.scrollHeight - (document.getElementById('form-note')!.getBoundingClientRect().bottom + scrollY));
    assert.ok(room >= 120, 'room below the last field: ' + room);
    const before = await page.evaluate(() => [scrollY, document.documentElement.scrollHeight]);
    await blur(page);
    await page.waitForFunction(() => !document.getElementById('app')!.classList.contains('form-field-focused'));
    assert.deepEqual(await page.evaluate(() => [scrollY, document.documentElement.scrollHeight]), before);
  } finally { await browser.close(); }
});

test('a re-render that removes the focused field brings the bars back', async () => {
  const { page, browser } = await openForm(phone());
  try {
    await page.evaluate(() => {
      document.getElementById('receipt-details')!.hidden = false;
      const field = document.createElement('input');
      field.id = 'rendered-field';
      document.getElementById('receipt-items')!.appendChild(field);
    });
    await tapWithKeyboard(page, '#rendered-field');
    assert.deepEqual(await bars(page), HIDDEN);
    await page.evaluate(() => { document.getElementById('receipt-items')!.textContent = ''; });
    await page.waitForTimeout(150);
    assert.deepEqual(await bars(page), SHOWN);
  } finally { await browser.close(); }
});

// iOS opens the keyboard only for a field the user touched: focus that code moves (a re-render, the end of an analysis)
// opens none, so it must not hide the save button and the navigation (#111).
test('focus that arrives without a touch does not hide the bars, also after a re-render puts it on a new field', async () => {
  const { page, browser } = await openForm(phone());
  try {
    await page.evaluate(() => document.getElementById('form-amount')!.focus());
    assert.deepEqual(await bars(page), SHOWN);
    await page.evaluate(() => {
      document.getElementById('receipt-details')!.hidden = false;
      const field = document.createElement('select');
      document.getElementById('receipt-items')!.appendChild(field);
      field.focus();
    });
    await page.waitForTimeout(150);
    assert.deepEqual(await bars(page), SHOWN);
  } finally { await browser.close(); }
});

test('Enter in a field closes the keyboard so a save error stays visible', async () => {
  const { page, browser } = await openForm(phone());
  try {
    await page.tap('#form-vendor');
    await page.keyboard.press('Enter');
    await page.waitForSelector('#form-save-error', { state: 'visible' });
    await page.waitForFunction(() => !document.getElementById('app')!.classList.contains('form-field-focused'));
    assert.deepEqual(await bars(page), SHOWN);
  } finally { await browser.close(); }
});

test('chips do not hide the bars, and leaving the form never leaves the navigation hidden', async () => {
  const { page, browser } = await openForm(phone());
  try {
    await page.tap('#form-payment-chips [data-value=cash]');
    assert.deepEqual(await bars(page), SHOWN);
    await page.tap('#form-amount');
    await page.evaluate(() => showScreen('transactions'));
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.bottom-nav')!).visibility), 'visible');
  } finally { await browser.close(); }
});

test('a validation error on a touch device keeps the save bar and its message on screen', async () => {
  const { page, browser } = await openForm(phone());
  try {
    await page.tap('#form-category-chips button >> nth=0');
    await page.tap('#form-save');
    await page.waitForSelector('#form-save-error', { state: 'visible' });
    assert.notEqual(await page.evaluate(() => document.activeElement!.id), 'form-amount');
    assert.deepEqual(await bars(page), SHOWN);
    assert.ok(await page.locator('#form-amount').isVisible());
  } finally { await browser.close(); }
});

test('with a mouse, focus changes nothing, and no width overflows while focused', async () => {
  const { page, browser } = await openForm({ viewport: { width: 1200, height: 800 } });
  try {
    await page.focus('#form-amount');
    assert.deepEqual(await bars(page), SHOWN);
  } finally { await browser.close(); }
  for (const width of [320, 390, 899, 1200]) {
    const { page: wide, browser: other } = await openForm(phone(width, 700));
    try {
      await tapWithKeyboard(wide, '#form-amount');
      assert.deepEqual(await bars(wide), HIDDEN);
      assert.ok(await wide.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'width ' + width);
    } finally { await other.close(); }
  }
});

// iOS Safari: closing the keyboard (Done, a swipe) can leave the field focused. The bars hide only while the keyboard
// is out, which shows as a shorter visualViewport; when it is back to its full height they return although focus stays.
test('closing the keyboard brings the bars back even when the field keeps focus', async () => {
  const { page, browser } = await openForm(phone(390, 664));
  try {
    await page.tap('#form-vendor');
    await page.setViewportSize({ width: 390, height: 364 }); // keyboard out
    await page.waitForFunction(() => document.getElementById('app')!.classList.contains('form-field-focused'));
    assert.deepEqual(await bars(page), HIDDEN);
    await page.setViewportSize({ width: 390, height: 664 }); // keyboard closed, focus kept
    await page.waitForFunction(() => !document.getElementById('app')!.classList.contains('form-field-focused'));
    assert.equal(await page.evaluate(() => document.activeElement!.id), 'form-vendor');
    assert.deepEqual(await bars(page), SHOWN);
    assert.ok(await page.locator('#form-save').isVisible());
  } finally { await browser.close(); }
});

test('without visualViewport the bars follow focus as before', async () => {
  const { page, browser } = await openForm(phone(390, 664));
  try {
    await page.evaluate(() => Object.defineProperty(window, 'visualViewport', { value: undefined, configurable: true }));
    await page.tap('#form-vendor');
    assert.deepEqual(await bars(page), HIDDEN);
    await blur(page);
    await page.waitForFunction(() => !document.getElementById('app')!.classList.contains('form-field-focused'));
    assert.deepEqual(await bars(page), SHOWN);
  } finally { await browser.close(); }
});
