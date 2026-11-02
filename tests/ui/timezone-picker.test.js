const assert = require('node:assert/strict');
const test = require('node:test');
const { openApp } = require('../helpers/live-page');

const idle = (page) => page.waitForFunction(() => document.getElementById('status').hidden, null, { timeout: 15000 });
const groups = (page) => page.evaluate(() => Array.from(document.querySelectorAll('#general-timezone optgroup')).map((group) => [group.label, Array.from(group.children).map((option) => option.textContent)]));
const options = (page) => page.evaluate(() => Array.from(document.querySelectorAll('#general-timezone optgroup:last-child option')).map((option) => option.value));
const LABEL = /^\(UTC[+-]\d{2}:\d{2}\) [A-Z][^,]+(?:, [A-Z][^,]+){0,2}$/;

async function openGeneral(page, browserZone) {
  if (browserZone) await page.evaluate((zone) => { browserTimezone = () => zone; }, browserZone);
  await page.evaluate(() => showScreen('settings'));
  await idle(page);
  await page.click('[data-settings-target=general]');
}

test('the curated list covers every region once per clock rule, sorted by offset with up to three cities', async () => {
  const { page, browser, consoleErrors } = await openApp();
  try {
    await openGeneral(page, 'Asia/Bangkok');
    const info = await page.evaluate(() => TIMEZONE_CHOICES.map((choice) => ({ zone: choice.zone, offset: timezoneInfo(choice.zone).offset, pattern: timezoneInfo(choice.zone).pattern })));
    assert.ok(info.length >= 40 && info.length <= 55, String(info.length));
    // Every choice is a valid zone and follows its own offsets and daylight-saving changes.
    assert.ok(info.every((item) => item.pattern));
    assert.equal(new Set(info.map((item) => item.pattern)).size, info.length);
    // No region dominates.
    const regions = {};
    for (const item of info) { const region = item.zone.split('/')[0]; regions[region] = (regions[region] || 0) + 1; }
    for (const region of ['Africa', 'America', 'Asia', 'Australia', 'Europe', 'Pacific']) assert.ok(regions[region] >= 2, region);
    // The only half-hour choice is India's; one-city half-hour zones are left out.
    assert.deepEqual(info.filter((item) => item.offset % 60).map((item) => item.zone), ['Asia/Kolkata']);
    assert.ok(Object.values(regions).every((count) => count <= info.length * 0.4));
    // Every whole-hour offset from -11 to +14 is offered.
    for (let hour = -11; hour <= 14; hour += 1) assert.ok(info.some((item) => item.offset === hour * 60 || item.pattern.split(',').some((part) => part.endsWith(':' + hour * 60))), String(hour));

    const list = await groups(page);
    assert.deepEqual(list.map((item) => item[0]), ['แนะนำ', 'เขตเวลาทั้งหมด']);
    assert.deepEqual(list[0][1], ['(UTC+07:00) Bangkok, Hanoi, Jakarta · ค่าปัจจุบัน · ตำแหน่งของคุณ']);
    assert.equal(list[1][1].length, info.length);
    assert.ok(list[1][1].every((text) => LABEL.test(text)), list[1][1].find((text) => !LABEL.test(text)));
    const offsets = list[1][1].map((text) => { const m = /^\(UTC([+-])(\d{2}):(\d{2})\)/.exec(text); return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])); });
    assert.deepEqual(offsets, offsets.slice().sort((a, b) => a - b));
    assert.ok(list[1][1].includes('(UTC+07:00) Bangkok, Hanoi, Jakarta'));
    assert.equal(await page.inputValue('#general-timezone'), 'Asia/Bangkok');
    assert.equal(await page.isVisible('#general-timezone-warning'), false);
    assert.deepEqual(consoleErrors, []);
  } finally { await browser.close(); }
});

test('same offsets with different daylight-saving rules stay separate choices', async () => {
  const { page, browser } = await openApp();
  try {
    await openGeneral(page);
    const choice = (zone) => page.evaluate((name) => (timezoneChoiceFor(name) || {}).zone || null, zone);
    for (const [a, b] of [['America/New_York', 'America/Bogota'], ['Europe/London', 'UTC'], ['Australia/Sydney', 'Australia/Brisbane'], ['America/Denver', 'America/Phoenix'], ['Europe/Athens', 'Asia/Jerusalem'], ['Europe/Athens', 'Asia/Beirut'], ['Europe/Paris', 'Africa/Lagos'], ['America/Chicago', 'America/Mexico_City']]) {
      assert.equal(await choice(a), a);
      assert.equal(await choice(b), b);
    }
    // Zones that keep the same clock all year fall into the matching choice.
    for (const [zone, expected] of [['Asia/Ho_Chi_Minh', 'Asia/Bangkok'], ['Asia/Saigon', 'Asia/Bangkok'], ['Asia/Calcutta', 'Asia/Kolkata'], ['Asia/Seoul', 'Asia/Tokyo'], ['Europe/Berlin', 'Europe/Paris'], ['America/Toronto', 'America/New_York'], ['America/Lima', 'America/Bogota'], ['Australia/Melbourne', 'Australia/Sydney']]) {
      assert.equal(await choice(zone), expected, zone);
    }
    for (const zone of ['America/St_Johns', 'Asia/Tehran', 'Asia/Kabul', 'Asia/Kathmandu', 'Asia/Yangon', 'Australia/Darwin', 'Australia/Adelaide']) assert.equal(await choice(zone), null, zone);
  } finally { await browser.close(); }
});

test('the saved zone and the browser zone are shown as their choices, one entry when they match', async () => {
  const { page, browser } = await openApp({ seed: (s) => { s.withMasterLock_(() => s.upsertSetting_('timezone', 'Asia/Ho_Chi_Minh')); } });
  try {
    await openGeneral(page, 'Europe/Berlin');
    let pinned = (await groups(page))[0][1];
    assert.equal(pinned[0], '(UTC+07:00) Bangkok, Hanoi, Jakarta · ค่าปัจจุบัน');
    assert.match(pinned[1], /^\(UTC\+0[12]:00\) Paris, Berlin, Rome · ตำแหน่งของคุณ$/);
    // The saved value is kept as it is, so opening and saving changes nothing and shows no warning.
    assert.equal(await page.inputValue('#general-timezone'), 'Asia/Ho_Chi_Minh');
    assert.equal(await page.isVisible('#general-timezone-warning'), false);
    assert.equal(await page.evaluate(() => document.querySelector('#general-timezone optgroup option:nth-child(2)').value), 'Europe/Paris');

    await page.evaluate(() => { browserTimezone = () => 'Asia/Jakarta'; renderTimezoneOptions('Asia/Ho_Chi_Minh'); });
    pinned = (await groups(page))[0][1];
    assert.deepEqual(pinned, ['(UTC+07:00) Bangkok, Hanoi, Jakarta · ค่าปัจจุบัน · ตำแหน่งของคุณ']);
  } finally { await browser.close(); }
});

test('a saved zone outside the list keeps its name first and stays in use without choosing again', async () => {
  const { page, browser, calls, server } = await openApp({ seed: (s) => { s.withMasterLock_(() => s.upsertSetting_('timezone', 'Antarctica/Troll')); } });
  try {
    await openGeneral(page, 'Asia/Bangkok');
    const pinned = (await groups(page))[0][1];
    assert.match(pinned[0], /^\(UTC\+0[02]:00\) Antarctica\/Troll · ค่าปัจจุบัน$/);
    assert.equal(pinned[1], '(UTC+07:00) Bangkok, Hanoi, Jakarta · ตำแหน่งของคุณ');
    assert.equal(await page.inputValue('#general-timezone'), 'Antarctica/Troll');
    assert.equal(await page.isVisible('#general-timezone-warning'), false);
    await page.selectOption('#general-week-start', 'sunday');
    await page.click('#general-settings-save');
    await page.waitForFunction(() => document.getElementById('general-settings-status').textContent === 'บันทึกแล้ว');
    assert.equal(calls.filter((call) => call.name === 'updateGeneralSettings').slice(-1)[0].args[0].timezone, 'Antarctica/Troll');
    assert.equal(server.readAll_('settings').find((row) => row.key === 'timezone').value, 'Antarctica/Troll');
  } finally { await browser.close(); }
});

test('typing filters by city or offset, keeps the choice, and saving a picked zone warns first', async () => {
  const { page, browser, calls, server } = await openApp();
  try {
    await openGeneral(page, 'Asia/Bangkok');
    await page.fill('#general-timezone-filter', 'new york');
    assert.deepEqual(await options(page), ['America/New_York']);
    await page.fill('#general-timezone-filter', 'Seoul');
    assert.deepEqual(await options(page), ['Asia/Tokyo']);
    assert.equal(await page.inputValue('#general-timezone'), 'Asia/Bangkok');
    await page.fill('#general-timezone-filter', '+09:00');
    assert.deepEqual(await options(page), ['Asia/Tokyo']);
    await page.fill('#general-timezone-filter', '+9');
    assert.ok((await options(page)).includes('Asia/Tokyo'));
    await page.fill('#general-timezone-filter', '-05:00');
    const minusFive = await options(page);
    assert.ok(minusFive.includes('America/Bogota'));
    await page.fill('#general-timezone-filter', 'tokyo');
    await page.selectOption('#general-timezone', 'Asia/Tokyo');
    assert.equal(await page.isVisible('#general-timezone-warning'), true);
    if (process.env.SHOT_DIR) {
      for (const [name, width] of [['pc', 1280], ['phone', 390]]) {
        await page.setViewportSize({ width, height: 900 });
        await page.screenshot({ path: `${process.env.SHOT_DIR}/tzc-${name}.png` });
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, name);
      }
    }
    await page.fill('#general-timezone-filter', 'zzzz');
    assert.deepEqual(await options(page), []);
    assert.equal(await page.inputValue('#general-timezone'), 'Asia/Tokyo');
    await page.fill('#general-timezone-filter', '');
    assert.equal(await page.inputValue('#general-timezone'), 'Asia/Tokyo');
    await page.click('#general-settings-save');
    await page.waitForFunction(() => document.getElementById('general-settings-status').textContent === 'บันทึกแล้ว');
    assert.equal(calls.filter((call) => call.name === 'updateGeneralSettings').slice(-1)[0].args[0].timezone, 'Asia/Tokyo');
    assert.equal(server.readAll_('settings').find((row) => row.key === 'timezone').value, 'Asia/Tokyo');
    assert.equal(await page.isVisible('#general-timezone-warning'), false);
    assert.equal((await groups(page))[0][1][0], '(UTC+09:00) Tokyo, Seoul · ค่าปัจจุบัน');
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

test('a browser in a left-out half-hour zone is offered by its own name, never rounded to a whole hour', async () => {
  const { page, browser } = await openApp();
  try {
    await openGeneral(page, 'Asia/Tehran');
    assert.deepEqual((await groups(page))[0][1], ['(UTC+07:00) Bangkok, Hanoi, Jakarta · ค่าปัจจุบัน', '(UTC+03:30) Asia/Tehran · ตำแหน่งของคุณ']);
    await page.fill('#general-timezone-filter', 'tehran');
    assert.deepEqual(await options(page), []);
  } finally { await browser.close(); }
});
