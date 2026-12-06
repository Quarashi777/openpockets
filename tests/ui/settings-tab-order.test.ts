import assert from 'node:assert/strict';
import test from 'node:test';
import { openApp } from '../helpers/live-page.ts';
import type { Intercept } from '../helpers/live-page.ts';
import type { Page } from 'playwright';

const tabs = (page: Page) => page.evaluate(() => Array.from(document.querySelectorAll('[data-settings-target]')).map((button) => [button.textContent, button.getAttribute('aria-selected')]));
const shown = (page: Page) => page.evaluate(() => Array.from(document.querySelectorAll('[data-settings-section]')).filter((panel) => !(panel as HTMLElement).hidden).map((panel) => (panel as HTMLElement).dataset.settingsSection));

test('owner: settings lists ทั่วไป first and opens on it', async () => {
  const { page, browser, consoleErrors } = await openApp();
  try {
    await page.evaluate(() => showScreen('settings'));
    await page.waitForFunction(() => document.getElementById('status')!.hidden);
    assert.deepEqual(await tabs(page), [['ทั่วไป', 'true'], ['การตั้งค่า AI', 'false'], ['บัญชี', 'false'], ['หมวดหมู่', 'false'], ['ผู้ใช้', 'false']]);
    assert.deepEqual(await shown(page), ['general']);
    if (process.env.SHOT_DIR) for (const [name, width] of [['pc', 1280], ['phone', 390]] as [string, number][]) {
      await page.setViewportSize({ width, height: 900 });
      await page.screenshot({ path: `${process.env.SHOT_DIR}/settings-${name}.png` });
    }
    assert.deepEqual(consoleErrors, []);
  } finally { await browser.close(); }
});

test('member: settings is not offered, so no hidden owner tab can open empty', async () => {
  const intercept: Intercept = (name, args, server) => {
    if (name !== 'getBootstrap') return undefined;
    const result = JSON.parse(JSON.stringify(server.getBootstrap()));
    result.data.user.role = 'member';
    return result;
  };
  const { page, browser } = await openApp({ intercept });
  try {
    const nav = await page.evaluate(() => document.getElementById('bottom-nav')!.textContent);
    assert.ok(!nav.includes('ตั้งค่า'));
    assert.ok(nav.includes('หน้าหลัก'));
  } finally { await browser.close(); }
});
