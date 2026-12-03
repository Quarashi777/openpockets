import assert from 'node:assert/strict';
import test from 'node:test';
import { openApp } from '../helpers/live-page.ts';
import type { LiveServer } from '../helpers/live-page.ts';
import type { Page } from 'playwright';

const rows = (page: Page) => page.evaluate(() => Array.from(document.querySelectorAll('#user-settings-list .settings-row')).map((row) => [row.querySelector('.settings-email')!.textContent, Array.from(row.querySelectorAll('button')).map((button) => button.textContent), (row.querySelector('.settings-row-note') || {}).textContent || '']));

async function openUsers(page: Page) {
  await page.evaluate(() => showScreen('settings'));
  await page.waitForFunction(() => document.getElementById('status')!.hidden);
  await page.click('[data-settings-target=users]');
  await page.waitForFunction(() => document.querySelectorAll('#user-settings-list .settings-row').length > 0);
}

test('the last active owner row shows why instead of buttons that the server refuses (LAST_OWNER)', async () => {
  // The shared fake sheet lists owner@example.com twice; keep one row so it really is the only active owner.
  const seed = (s: LiveServer) => {
    const sheet = s.SpreadsheetApp.getActiveSpreadsheet().getSheetByName('users');
    sheet!.values = sheet!.values.filter((row, index) => index === 0 || sheet!.values.findIndex((other) => other[0] === row[0]) === index);
    s.withMasterLock_(() => s.appendRow_('users', { email: 'member@example.com', displayName: 'Member', role: 'member', active: true, createdAt: 'now' }));
  };
  const { page, browser, server } = await openApp({ seed });
  try {
    await openUsers(page);
    const list = await rows(page);
    for (const row of list.filter((item) => item[0] === 'owner@example.com')) assert.deepEqual(row.slice(1), [[], 'ต้องมีเจ้าของที่ใช้งานอย่างน้อยหนึ่งคน']);
    assert.deepEqual(list.find((item) => item[0] === 'member@example.com')!.slice(1), [['เปลี่ยนเป็นเจ้าของ', 'ปิดใช้งาน'], '']);
    assert.equal((server.updateUser({ email: 'owner@example.com', patch: { active: false } }) as ApiFailure).error.code, 'LAST_OWNER');
  } finally { await browser.close(); }
});

test('with a second active owner both owner rows offer the buttons again', async () => {
  const { page, browser } = await openApp({ seed: (s) => { s.withMasterLock_(() => s.appendRow_('users', { email: 'second@example.com', displayName: 'Second', role: 'owner', active: true, createdAt: 'now' })); } });
  try {
    await openUsers(page);
    for (const row of await rows(page)) assert.deepEqual(row.slice(1), [['เปลี่ยนเป็นสมาชิก', 'ปิดใช้งาน'], ''], row[0] as string);
  } finally { await browser.close(); }
});
