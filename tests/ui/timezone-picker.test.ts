import assert from 'node:assert/strict';
import test from 'node:test';
import { openApp } from '../helpers/live-page.ts';
import type { Page } from 'playwright';

const idle = (page: Page) => page.waitForFunction(() => document.getElementById('status')!.hidden, null, { timeout: 15000 });
// The dropdown rows as [group, [option texts]] in order, read even while the list is closed.
const groups = (page: Page) => page.evaluate(() => {
  const result: [string | null, (string | null)[]][] = [];
  document.querySelectorAll('#general-timezone-list li').forEach((item) => {
    if (item.classList.contains('timezone-group')) result.push([item.textContent, []]);
    else if (item.getAttribute('role') === 'option') result[result.length - 1][1].push(item.textContent);
  });
  return result;
});
const allValues = (page: Page) => page.evaluate(() => {
  let group = '';
  const values: (string | undefined)[] = [];
  document.querySelectorAll('#general-timezone-list li').forEach((item) => {
    if (item.classList.contains('timezone-group')) group = item.textContent;
    else if (item.getAttribute('role') === 'option' && group === 'เขตเวลาทั้งหมด') values.push((item as HTMLElement).dataset.value);
  });
  return values;
});
const value = (page: Page) => page.inputValue('#general-timezone');
const listOpen = (page: Page) => page.isVisible('#general-timezone-list');
const LABEL = /^\(UTC[+-]\d{2}:\d{2}\) [A-Z][^,]+(?:, [A-Z][^,]+){0,2}$/;

async function openGeneral(page: Page, browserZone?: string) {
  if (browserZone) await page.evaluate((zone) => { browserTimezone = () => zone; }, browserZone);
  await page.evaluate(() => showScreen('settings'));
  await idle(page);
  await page.click('[data-settings-target=general]');
}

async function search(page: Page, text: string) {
  await page.click('#general-timezone-filter');
  await page.fill('#general-timezone-filter', text);
}

test('the curated list covers every region once per clock rule, sorted by offset with well-known cities', async () => {
  const { page, browser, consoleErrors } = await openApp();
  try {
    await openGeneral(page, 'Asia/Bangkok');
    const info: { zone: string; offset: number; pattern: string }[] = await page.evaluate(() => TIMEZONE_CHOICES.map((choice: { zone: string }) => ({ zone: choice.zone, offset: timezoneInfo(choice.zone).offset, pattern: timezoneInfo(choice.zone).pattern })));
    assert.ok(info.length >= 30 && info.length <= 45, String(info.length));
    assert.ok(info.every((item) => item.pattern));
    assert.equal(new Set(info.map((item) => item.pattern)).size, info.length);
    const regions: Record<string, number> = {};
    for (const item of info) { const region = item.zone.split('/')[0]; regions[region] = (regions[region] || 0) + 1; }
    for (const region of ['Africa', 'America', 'Asia', 'Australia', 'Europe', 'Pacific']) assert.ok(regions[region] >= 2, region);
    assert.ok(Object.values(regions).every((count) => count <= info.length * 0.4));
    assert.deepEqual(info.filter((item) => item.offset % 60).map((item) => item.zone), ['Asia/Kolkata']);
    for (const zone of ['Pacific/Pago_Pago', 'America/Noronha', 'America/Nuuk', 'Atlantic/Azores', 'Atlantic/Cape_Verde', 'Asia/Beirut', 'Pacific/Kiritimati', 'Asia/Tehran']) assert.ok(!info.some((item) => item.zone === zone), zone);

    // Closed, the box shows the chosen label; the list stays hidden until the box is used.
    assert.equal(await listOpen(page), false);
    assert.equal(await page.inputValue('#general-timezone-filter'), '(UTC+07:00) Bangkok, Hanoi, Jakarta');
    assert.equal(await value(page), 'Asia/Bangkok');
    await page.click('#general-timezone-filter');
    assert.equal(await listOpen(page), true);
    assert.equal(await page.inputValue('#general-timezone-filter'), '');
    const list = await groups(page);
    assert.deepEqual(list.map((item) => item[0]), ['แนะนำ', 'เขตเวลาทั้งหมด']);
    assert.deepEqual(list[0][1], ['(UTC+07:00) Bangkok, Hanoi, Jakarta · ค่าปัจจุบัน · ตำแหน่งของคุณ']);
    assert.equal(list[1][1].length, info.length);
    assert.ok(list[1][1].every((text) => LABEL.test(text!)), list[1][1].find((text) => !LABEL.test(text!)) as string | undefined);
    const offsets = list[1][1].map((text) => { const m = /^\(UTC([+-])(\d{2}):(\d{2})\)/.exec(text!); return (m![1] === '-' ? -1 : 1) * (Number(m![2]) * 60 + Number(m![3])); });
    assert.deepEqual(offsets, offsets.slice().sort((a, b) => a - b));
    assert.equal(await page.isVisible('#general-timezone-warning'), false);
    assert.deepEqual(consoleErrors, []);
  } finally { await browser.close(); }
});

test('same offsets with different daylight-saving rules stay separate choices; left-out places follow a same-clock choice', async () => {
  const { page, browser } = await openApp();
  try {
    await openGeneral(page);
    const choice = (zone: string) => page.evaluate((name) => (timezoneChoiceFor(name) || {}).zone || null, zone);
    for (const [a, b] of [['America/New_York', 'America/Bogota'], ['Europe/London', 'UTC'], ['Australia/Sydney', 'Australia/Brisbane'], ['America/Denver', 'America/Phoenix'], ['Europe/Athens', 'Asia/Jerusalem'], ['Europe/Paris', 'Africa/Lagos'], ['America/Chicago', 'America/Mexico_City']] as [string, string][]) {
      assert.equal(await choice(a), a);
      assert.equal(await choice(b), b);
    }
    for (const [zone, expected] of [['Asia/Ho_Chi_Minh', 'Asia/Bangkok'], ['Asia/Calcutta', 'Asia/Kolkata'], ['Asia/Seoul', 'Asia/Tokyo'], ['Europe/Berlin', 'Europe/Paris'], ['America/Toronto', 'America/New_York'], ['Australia/Melbourne', 'Australia/Sydney'], ['Atlantic/Cape_Verde', null], ['Asia/Tehran', null]] as [string, string | null][]) {
      assert.equal(await choice(zone), expected, zone);
    }
  } finally { await browser.close(); }
});

test('the saved zone and the browser zone are shown as their choices, one entry when they match', async () => {
  const { page, browser } = await openApp({ seed: (s) => { s.withMasterLock_(() => s.upsertSetting_('timezone', 'Asia/Ho_Chi_Minh')); } });
  try {
    await openGeneral(page, 'Europe/Berlin');
    let pinned = (await groups(page))[0][1];
    assert.equal(pinned[0], '(UTC+07:00) Bangkok, Hanoi, Jakarta · ค่าปัจจุบัน');
    assert.match(pinned[1]!, /^\(UTC\+0[12]:00\) Paris, Berlin, Rome · ตำแหน่งของคุณ$/);
    // The saved value is kept as it is, so opening and saving changes nothing and shows no warning.
    assert.equal(await value(page), 'Asia/Ho_Chi_Minh');
    assert.equal(await page.isVisible('#general-timezone-warning'), false);
    await page.evaluate(() => { browserTimezone = () => 'Asia/Jakarta'; renderTimezoneOptions('Asia/Ho_Chi_Minh'); });
    pinned = (await groups(page))[0][1];
    assert.deepEqual(pinned, ['(UTC+07:00) Bangkok, Hanoi, Jakarta · ค่าปัจจุบัน · ตำแหน่งของคุณ']);
  } finally { await browser.close(); }
});

test('a saved zone outside the list keeps its name and stays in use without choosing again', async () => {
  const { page, browser, calls, server } = await openApp({ seed: (s) => { s.withMasterLock_(() => s.upsertSetting_('timezone', 'Asia/Tehran')); } });
  try {
    await openGeneral(page, 'Asia/Bangkok');
    assert.equal(await page.inputValue('#general-timezone-filter'), '(UTC+03:30) Asia/Tehran');
    assert.deepEqual((await groups(page))[0][1], ['(UTC+03:30) Asia/Tehran · ค่าปัจจุบัน', '(UTC+07:00) Bangkok, Hanoi, Jakarta · ตำแหน่งของคุณ']);
    assert.equal(await page.isVisible('#general-timezone-warning'), false);
    await page.selectOption('#general-week-start', 'sunday');
    await page.click('#general-settings-save');
    await page.waitForFunction(() => document.getElementById('general-settings-status')!.textContent === 'บันทึกแล้ว');
    assert.equal(calls.filter((call) => call.name === 'updateGeneralSettings').slice(-1)[0].args[0].timezone, 'Asia/Tehran');
    assert.equal(server.readAll_('settings').find((row) => row.key === 'timezone')!.value, 'Asia/Tehran');
  } finally { await browser.close(); }
});

test('typing shows matching rows in the dropdown; a tap picks one, warns, and saves', async () => {
  const { page, browser, calls, server } = await openApp();
  try {
    await openGeneral(page, 'Asia/Bangkok');
    await search(page, 'new york');
    assert.equal(await listOpen(page), true);
    assert.deepEqual(await allValues(page), ['America/New_York']);
    await search(page, 'Seoul');
    assert.deepEqual(await allValues(page), ['Asia/Tokyo']);
    await search(page, '+09:00');
    assert.deepEqual(await allValues(page), ['Asia/Tokyo']);
    await search(page, '-05:00');
    assert.ok((await allValues(page)).includes('America/Bogota'));
    await search(page, 'zzzz');
    assert.deepEqual(await groups(page), []);
    assert.equal(await page.textContent('#general-timezone-list'), 'ไม่พบเขตเวลา');
    assert.equal(await value(page), 'Asia/Bangkok');

    await search(page, 'tokyo');
    if (process.env.SHOT_DIR) {
      for (const [name, width] of [['pc', 1280], ['phone', 390]] as [string, number][]) {
        await page.setViewportSize({ width, height: 900 });
        await page.screenshot({ path: `${process.env.SHOT_DIR}/combo-${name}.png` });
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, name);
      }
    }
    await page.click('#general-timezone-list [data-value="Asia/Tokyo"]');
    assert.equal(await listOpen(page), false);
    assert.equal(await value(page), 'Asia/Tokyo');
    assert.equal(await page.inputValue('#general-timezone-filter'), '(UTC+09:00) Tokyo, Seoul');
    assert.equal(await page.isVisible('#general-timezone-warning'), true);

    // Escape and leaving the box keep the choice and restore its label.
    await search(page, 'lond');
    await page.keyboard.press('Escape');
    assert.equal(await listOpen(page), false);
    assert.equal(await value(page), 'Asia/Tokyo');
    assert.equal(await page.inputValue('#general-timezone-filter'), '(UTC+09:00) Tokyo, Seoul');
    await search(page, 'lond');
    await page.click('#general-week-start');
    assert.equal(await listOpen(page), false);
    assert.equal(await value(page), 'Asia/Tokyo');

    await page.click('#general-settings-save');
    await page.waitForFunction(() => document.getElementById('general-settings-status')!.textContent === 'บันทึกแล้ว');
    assert.equal(calls.filter((call) => call.name === 'updateGeneralSettings').slice(-1)[0].args[0].timezone, 'Asia/Tokyo');
    assert.equal(server.readAll_('settings').find((row) => row.key === 'timezone')!.value, 'Asia/Tokyo');
    assert.equal(await page.isVisible('#general-timezone-warning'), false);
    assert.equal((await groups(page))[0][1][0], '(UTC+09:00) Tokyo, Seoul · ค่าปัจจุบัน');
  } finally { await browser.close(); }
});

test('the keyboard moves through the dropdown and Enter picks', async () => {
  const { page, browser } = await openApp();
  try {
    await openGeneral(page, 'Asia/Bangkok');
    await search(page, 'paris');
    await page.keyboard.press('ArrowDown');
    assert.equal(await page.getAttribute('#general-timezone-filter', 'aria-activedescendant'), await page.getAttribute('#general-timezone-list [data-value="Europe/Paris"]', 'id'));
    await page.keyboard.press('Enter');
    assert.equal(await value(page), 'Europe/Paris');
    assert.equal(await listOpen(page), false);
    assert.equal(await page.getAttribute('#general-timezone-filter', 'aria-expanded'), 'false');
    // A single match is picked by Enter without moving to it first.
    await search(page, 'cairo');
    await page.keyboard.press('Enter');
    assert.equal(await value(page), 'Africa/Cairo');
  } finally { await browser.close(); }
});

test('a browser in a left-out zone is offered by its own name, never moved to another clock', async () => {
  const { page, browser } = await openApp();
  try {
    await openGeneral(page, 'Asia/Tehran');
    assert.deepEqual((await groups(page))[0][1], ['(UTC+07:00) Bangkok, Hanoi, Jakarta · ค่าปัจจุบัน', '(UTC+03:30) Asia/Tehran · ตำแหน่งของคุณ']);
    await search(page, 'tehran');
    assert.deepEqual(await groups(page), [['แนะนำ', ['(UTC+03:30) Asia/Tehran · ตำแหน่งของคุณ']]]);
  } finally { await browser.close(); }
});

test('a tampered zone is refused by the server and nothing is written', async () => {
  const { page, browser, server } = await openApp();
  try {
    const result = await page.evaluate(() => new Promise((resolve) => google.script.run.withSuccessHandler(resolve).updateGeneralSettings({ weekStart: 'monday', timezone: 'Mars/Base', currency: 'THB' })));
    assert.equal((result as ApiFailure).error.code, 'VALIDATION_ERROR');
    assert.equal((server.readAll_('settings').find((row) => row.key === 'timezone') || { value: 'Asia/Bangkok' }).value, 'Asia/Bangkok');
  } finally { await browser.close(); }
});
