const assert = require('node:assert/strict');
const test = require('node:test');
const { openApp } = require('../helpers/live-page');

const SHORT_LIST = ['Asia/Bangkok', 'Asia/Ho_Chi_Minh', 'Asia/Jakarta', 'Asia/Singapore', 'Asia/Manila', 'Asia/Shanghai', 'Asia/Tokyo', 'Asia/Seoul', 'Asia/Kolkata', 'Europe/London', 'America/New_York', 'UTC'];
const idle = (page) => page.waitForFunction(() => document.getElementById('status').hidden, null, { timeout: 15000 });
const groups = (page) => page.evaluate(() => Array.from(document.querySelectorAll('#general-timezone optgroup')).map((group) => [group.label, Array.from(group.children).map((option) => option.textContent)]));
const options = (page) => page.evaluate(() => Array.from(document.querySelectorAll('#general-timezone option')).map((option) => option.value));

async function openGeneral(page) {
  await page.evaluate(() => showScreen('settings'));
  await idle(page);
  await page.click('[data-settings-target=general]');
}

test('every browser zone is offered by region with today\'s offset, the saved zone first', async () => {
  const { page, browser, consoleErrors } = await openApp();
  try {
    await openGeneral(page);
    const all = await page.evaluate(() => Intl.supportedValuesOf('timeZone'));
    const values = await options(page);
    assert.ok(all.every((zone) => values.includes(zone)));
    assert.ok(values.includes('UTC'));
    assert.equal(await page.inputValue('#general-timezone'), 'Asia/Bangkok');
    const list = await groups(page);
    assert.equal(list[0][0], 'แนะนำ');
    const local = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
    if (local === 'Asia/Bangkok') assert.deepEqual(list[0][1], ['Asia/Bangkok (UTC+7) · ค่าปัจจุบัน · ตำแหน่งของคุณ']);
    else assert.equal(list[0][1][0], 'Asia/Bangkok (UTC+7) · ค่าปัจจุบัน');
    const regions = list.slice(1).map((item) => item[0]);
    for (const region of ['Africa', 'America', 'Asia', 'Australia', 'Europe', 'Pacific']) assert.ok(regions.includes(region), region);
    const asia = list.find((item) => item[0] === 'Asia')[1];
    assert.ok(asia.includes('Asia/Tokyo (UTC+9)'));
    // Chromium lists some legacy ICU names, e.g. Asia/Katmandu.
    assert.ok(asia.some((text) => /^Asia\/Kath?mandu \(UTC\+5:45\)$/.test(text)));
    assert.ok(list.find((item) => item[0] === 'America')[1].includes('America/St_Johns (UTC-2:30)'));
    assert.equal(await page.isVisible('#general-timezone-warning'), false);
    assert.deepEqual(consoleErrors, []);
  } finally { await browser.close(); }
});

test('the same saved and local zone is one entry; a different local zone gets its own', async () => {
  const { page, browser } = await openApp();
  try {
    await page.evaluate(() => { browserTimezone = () => 'Asia/Bangkok'; });
    await openGeneral(page);
    assert.deepEqual((await groups(page))[0][1], ['Asia/Bangkok (UTC+7) · ค่าปัจจุบัน · ตำแหน่งของคุณ']);
    await page.evaluate(() => { browserTimezone = () => 'Europe/Paris'; renderTimezoneOptions('Asia/Bangkok'); });
    const pinned = (await groups(page))[0][1];
    assert.equal(pinned.length, 2);
    assert.equal(pinned[0], 'Asia/Bangkok (UTC+7) · ค่าปัจจุบัน');
    assert.match(pinned[1], /^Europe\/Paris \(UTC\+[12]\) · ตำแหน่งของคุณ$/);
  } finally { await browser.close(); }
});

test('typing filters by name or offset, keeps the choice, and saving a picked zone still warns first', async () => {
  const { page, browser, calls, server } = await openApp();
  try {
    await openGeneral(page);
    await page.fill('#general-timezone-filter', 'new york');
    let values = await options(page);
    assert.ok(values.includes('America/New_York'));
    assert.ok(!values.includes('Asia/Tokyo'));
    assert.equal(await page.inputValue('#general-timezone'), 'Asia/Bangkok');
    await page.fill('#general-timezone-filter', '+9');
    values = await options(page);
    assert.ok(values.includes('Asia/Tokyo') && values.includes('Asia/Seoul'));
    assert.ok(!values.includes('America/New_York'));
    await page.selectOption('#general-timezone', 'Asia/Tokyo');
    assert.equal(await page.isVisible('#general-timezone-warning'), true);
    await page.fill('#general-timezone-filter', 'zzzz');
    assert.equal(await page.inputValue('#general-timezone'), 'Asia/Tokyo');
    await page.fill('#general-timezone-filter', '');
    assert.equal(await page.inputValue('#general-timezone'), 'Asia/Tokyo');
    assert.equal(await page.isVisible('#general-timezone-warning'), true);
    if (process.env.SHOT_DIR) {
      await page.fill('#general-timezone-filter', 'tokyo');
      for (const [name, width] of [['pc', 1280], ['phone', 390]]) {
        await page.setViewportSize({ width, height: 900 });
        await page.screenshot({ path: `${process.env.SHOT_DIR}/tz-${name}.png` });
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, name);
      }
      await page.fill('#general-timezone-filter', '');
    }
    await page.click('#general-settings-save');
    await page.waitForFunction(() => document.getElementById('general-settings-status').textContent === 'บันทึกแล้ว');
    assert.equal(calls.filter((call) => call.name === 'updateGeneralSettings').slice(-1)[0].args[0].timezone, 'Asia/Tokyo');
    assert.equal(server.readAll_('settings').find((row) => row.key === 'timezone').value, 'Asia/Tokyo');
    assert.equal(await page.isVisible('#general-timezone-warning'), false);
    assert.equal((await groups(page))[0][1][0], 'Asia/Tokyo (UTC+9) · ค่าปัจจุบัน');
  } finally { await browser.close(); }
});

test('a tampered zone is refused by the server and nothing is written', async () => {
  const { page, browser, server } = await openApp();
  try {
    const result = await page.evaluate(() => new Promise((resolve) => google.script.run.withSuccessHandler(resolve).updateGeneralSettings({ weekStart: 'monday', timezone: 'Mars/Base', currency: 'THB' })));
    assert.equal(result.error.code, 'VALIDATION_ERROR');
    assert.equal((server.readAll_('settings').find((row) => row.key === 'timezone') || { value: 'Asia/Bangkok' }).value, 'Asia/Bangkok');
  } finally { await browser.close(); }
});

test('without Intl.supportedValuesOf the original twelve zones are offered', async () => {
  const { page, browser } = await openApp();
  try {
    await page.evaluate(() => { Intl.supportedValuesOf = undefined; });
    await openGeneral(page);
    const values = (await groups(page)).slice(1).flatMap((item) => item[1]).map((text) => text.replace(/ \(.*$/, ''));
    assert.deepEqual(values.sort(), SHORT_LIST.slice().sort());
  } finally { await browser.close(); }
});
