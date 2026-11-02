const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { loadAppsScript } = require('./helpers/apps-script-env');
const { addWorkshop } = require('./helpers/workshop');
const { FakeSpreadsheet, createSpreadsheetApp } = require('./helpers/fake-spreadsheet');

const src = (name) => path.resolve(__dirname, '..', 'src', name);

function load(email) {
  const spreadsheet = new FakeSpreadsheet();
  let activeEmail = 'owner@example.com';
  const globals = {
    SpreadsheetApp: createSpreadsheetApp(spreadsheet),
    Session: { getActiveUser: () => ({ getEmail: () => activeEmail }) },
    Utilities: { formatDate: () => '2026-09-10T12:00:00+07:00' }
  };
  const files = ['Config.gs', 'SheetRepo.gs', 'ApiResponse.gs', 'AuthService.gs', 'MasterService.gs', 'GeneralSettings.gs', 'AiProviders.gs', 'AiProviderAnthropic.gs', 'AiProviderGemini.gs', 'AiProviderOpenAiCompat.gs']
    .map(src).filter(require('node:fs').existsSync);
  const context = loadAppsScript(files, globals);
  if (typeof context.initializeSheets_ === 'function') { context.initializeSheets_(); addWorkshop(context); }
  spreadsheet.getSheetByName('users').values.push(['member@example.com', 'Member', 'member', true, 'now']);
  spreadsheet.getSheetByName('users').values.push(['disabled@example.com', 'Disabled', 'member', false, 'now']);
  activeEmail = email;
  return context;
}

test('getBootstrap returns normalized owner data and active masters', () => {
  const context = load('OWNER@example.com');
  assert.equal(typeof context.getBootstrap, 'function');
  const result = JSON.parse(JSON.stringify(context.getBootstrap()));
  assert.equal(result.ok, true);
  assert.deepEqual(result.data.user, { email: 'owner@example.com', displayName: 'owner@example.com', role: 'owner' });
  assert.deepEqual(result.data.businesses.map((item) => item.id), ['household', 'workshop']);
  assert.equal(result.data.categories.length, 23);
  assert.deepEqual(result.data.categories.find((item) => item.id === 'ws_packaging'), {
    id: 'ws_packaging', businessId: 'workshop', type: 'expense',
    nameTh: 'ค่าบรรจุภัณฑ์และขนส่ง', nameEn: 'Packaging & shipping',
    keywords: 'plastic bag, box, kerry, flash, j&t', sortOrder: 4
  });
  assert.deepEqual(result.data.settings, { currency: 'THB', timezone: 'Asia/Bangkok', driveRootFolderId: '', aiProvider: 'anthropic', aiModel: 'claude-sonnet-5', aiEffort: 'low', aiThinking: 'adaptive', weekStart: 'monday' });
});

test('getBootstrap lists every business in creation order, archived ones included, for stable colours', () => {
  const context = load('owner@example.com');
  context.appendRow_('businesses', { id: 'shop', nameTh: 'ร้านค้า', nameEn: 'Shop', active: true, sortOrder: 3, driveFolderId: '', createdAt: 'now' });
  const before = JSON.parse(JSON.stringify(context.getBootstrap())).data;
  assert.deepEqual(before.businessOrder, ['household', 'workshop', 'shop']);
  context.updateRow_('businesses', 'workshop', { active: false });
  const after = JSON.parse(JSON.stringify(context.getBootstrap())).data;
  assert.deepEqual(after.businesses.map((item) => item.id), ['household', 'shop'], 'the tab list drops the archived business');
  assert.deepEqual(after.businessOrder, ['household', 'workshop', 'shop'], 'the order keeps it');
});

test('getBootstrap authorizes an active member', () => {
  const result = load('member@example.com').getBootstrap();
  assert.equal(result.ok, true);
  assert.equal(result.data.user.role, 'member');
});

for (const email of ['missing@example.com', 'disabled@example.com', '']) {
  test(`getBootstrap rejects unauthorized identity: ${email || 'empty'}`, () => {
    const result = load(email).getBootstrap();
    assert.deepEqual(JSON.parse(JSON.stringify(result)), {
      ok: false,
      error: { code: 'UNAUTHORIZED', message: 'ไม่มีสิทธิ์เข้าใช้งาน' }
    });
  });
}
