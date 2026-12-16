import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { loadAppsScript } from './helpers/apps-script-env.ts';
import type { AppServer } from './helpers/apps-script-env.ts';
import { FakeSpreadsheet, createSheetsService, createSpreadsheetApp } from './helpers/fake-spreadsheet.ts';
import { loadClientI18n } from './helpers/client-i18n.ts';

const SRC = path.resolve(import.meta.dirname, '../dist');
const FILES = ['Config.js', 'SheetRepo.js', 'ApiResponse.js', 'AuthService.js', 'GeneralSettings.js', 'DateService.js', 'MasterService.js', 'SavingsService.js', 'AiProviders.js', 'AiProviderAnthropic.js', 'AiProviderGemini.js', 'AiProviderOpenAiCompat.js', 'ReceiptCalculation.js', 'ReceiptService.js', 'TransactionService.js'];

// Like Apps Script: 'XXX' gives the zone's real offset (Z for UTC) so saved zones pass the Utilities check.
function fakeOffset(date: Date, zone: string) {
  const name = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' }).formatToParts(date).find((part) => part.type === 'timeZoneName')!.value;
  return name === 'GMT' ? 'Z' : name.slice(3);
}

/** The context as the tests change it: currentEmail signs in someone else; formatDate is replaced by some tests. */
type Context = AppServer & { currentEmail?: string; SpreadsheetApp: { getActiveSpreadsheet(): FakeSpreadsheet }; Utilities: { formatDate: (date: Date, zone: string, pattern: string) => string } };
type Methods = Record<string, (...args: unknown[]) => unknown>;

function subject() {
  let held = false;
  let context: Context;
  const spreadsheet = new FakeSpreadsheet();
  context = loadAppsScript(FILES.map((file) => path.join(SRC, file)), {
    SpreadsheetApp: createSpreadsheetApp(spreadsheet), Sheets: createSheetsService(spreadsheet),
    Session: { getActiveUser: () => ({ getEmail: () => context && context.currentEmail || 'owner@example.com' }) },
    Utilities: { formatDate: (date: Date, zone: string, pattern: string) => pattern === 'XXX' ? fakeOffset(date, zone) : '2026-10-19' },
    LockService: { getScriptLock: () => ({ waitLock() { held = true; }, releaseLock() { held = false; } }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => null }) }
  });
  context.initializeSheets_();
  for (const name of ['updateRow_', 'appendRow_']) {
    // Cast: a test double that implements only what this test calls.
    const original = (context as unknown as Methods)[name];
    // Cast: a test double that implements only what this test calls.
    (context as unknown as Methods)[name] = (...args) => { if (args[0] === 'settings' && !held) throw new Error('unlocked settings write'); return original(...args); };
  }
  return { context, setting: (key: string) => (context.readAll_('settings').find((row) => row.key === key) || {} as Partial<SettingRow>).value };
}

test('general settings default to the current behaviour and ignore unknown values', () => {
  const { context } = subject();
  for (const [rows, expected] of [[{}, 'monday'], [{ week_start: 'monday' }, 'monday'], [{ week_start: 'sunday' }, 'sunday'], [{ week_start: 'friday' }, 'monday'], [{ week_start: ' sunday ' }, 'sunday']] as [SettingsMap, string][]) {
    assert.equal(context.generalSettingsFrom_(rows).weekStart, expected, JSON.stringify(rows));
  }
  const admin = JSON.parse(JSON.stringify((context.getAdminData() as ApiSuccess<AdminData>).data.generalSettings));
  assert.deepEqual(admin, { weekStart: 'monday', timezone: 'Asia/Bangkok', currency: 'THB', currencyFormat: { symbol: '฿', decimals: 2, name: 'Thai Baht', unit: 'บาท' } });
  assert.deepEqual(JSON.parse(JSON.stringify((context.getBootstrap() as ApiSuccess<Bootstrap>).data.general)), { weekStart: 'monday', timezone: 'Asia/Bangkok', currency: 'THB', currencyFormat: { symbol: '฿', decimals: 2, name: 'Thai Baht', unit: 'บาท' } });
  for (const [rows, expected] of [[{}, 'Asia/Bangkok'], [{ timezone: 'Asia/Tokyo' }, 'Asia/Tokyo'], [{ timezone: 'Mars/Base' }, 'Asia/Bangkok'], [{ timezone: 'asia/tokyo' }, 'Asia/Bangkok']] as [SettingsMap, string][]) {
    assert.equal(context.generalSettingsFrom_(rows).timezone, expected, JSON.stringify(rows));
  }
});

test('the owner saves the week start under the lock, adding the row when an old sheet lacks it', () => {
  const s = subject();
  const sheet = s.context.SpreadsheetApp.getActiveSpreadsheet().getSheetByName('settings');
  sheet!.values = sheet!.values.filter((row) => row[0] !== 'week_start');
  assert.equal(s.setting('week_start'), undefined);
  const result = s.context.updateGeneralSettings({ weekStart: 'sunday', timezone: 'Asia/Tokyo', currency: 'THB' });
  assert.deepEqual(JSON.parse(JSON.stringify(result)), { ok: true, data: { weekStart: 'sunday', timezone: 'Asia/Tokyo', currency: 'THB', currencyFormat: { symbol: '฿', decimals: 2, name: 'Thai Baht', unit: 'บาท' } } });
  assert.equal(s.setting('week_start'), 'sunday');
  assert.equal(s.setting('timezone'), 'Asia/Tokyo');
  assert.equal(s.context.appTimezone_(), 'Asia/Tokyo');
  assert.equal(s.context.updateGeneralSettings({ weekStart: 'monday', timezone: 'Asia/Bangkok', currency: 'THB' }).ok, true);
  assert.equal(s.setting('week_start'), 'monday');
  assert.equal(s.context.readAll_('settings').filter((row) => row.key === 'week_start').length, 1);
});

test('invalid values and members are refused without writing', () => {
  const s = subject();
  for (const payload of [{ weekStart: 'friday', timezone: 'Asia/Bangkok', currency: 'THB' }, { weekStart: '', timezone: 'Asia/Bangkok', currency: 'THB' }, { weekStart: 'monday', timezone: 'Mars/Base', currency: 'THB' }, { weekStart: 'monday', timezone: 'Asia/Bangkok', currency: 'KWD' }, { weekStart: 'monday', timezone: 'Asia/Bangkok' }, {}, null] as unknown[]) {
    // Not valid payloads, on purpose.
    assert.equal((s.context.updateGeneralSettings(payload as GeneralSettingsPayload) as ApiFailure).error.code, 'VALIDATION_ERROR');
  }
  s.context.withMasterLock_(() => s.context.appendRow_('users', { email: 'member@example.com', displayName: 'Member', role: 'member', active: true, createdAt: '2026-10-19' }));
  s.context.currentEmail = 'member@example.com';
  assert.equal((s.context.updateGeneralSettings({ weekStart: 'sunday', timezone: 'Asia/Tokyo', currency: 'JPY' }) as ApiFailure).error.code, 'UNAUTHORIZED');
  assert.equal(s.setting('timezone'), 'Asia/Bangkok');
  assert.equal(s.setting('week_start'), 'monday');
});

test('client periodBounds matches server getPeriod_ for both week starts', () => {
  const client = vm.createContext({ console, Intl, Date, setTimeout, clearTimeout });loadClientI18n(client);
  vm.runInContext(fs.readFileSync(path.resolve(import.meta.dirname, '../dist/ui/app.html'), 'utf8').replace(/<\/?script>/g, ''), client);
  const server = loadAppsScript([path.join(SRC, 'DateService.js')]);
  for (const weekStart of ['monday', 'sunday']) {
    for (const anchor of ['2026-02-01', '2026-03-31', '2026-08-30', '2026-10-13', '2026-11-01', '2027-05-31']) {
      for (const range of ['day', 'week', 'month']) {
        const period = server.getPeriod_(range, anchor, weekStart);
        assert.deepEqual(JSON.parse(JSON.stringify(client.periodBounds(range, anchor, weekStart))), { from: period.from, to: period.to }, `${weekStart} ${range} ${anchor}`);
      }
    }
  }
  const sunday = server.getPeriod_('week', '2026-10-13', 'sunday');
  assert.deepEqual([sunday.from, sunday.to], ['2026-09-27', '2026-10-31']);
  assert.equal(new Date(sunday.from + 'T00:00:00Z').getUTCDay(), 0);
  assert.deepEqual(JSON.parse(JSON.stringify(sunday.buckets.map((bucket) => bucket.key))), ['2026-09-27', '2026-10-04', '2026-10-11', '2026-10-18', '2026-10-25']);
  // The client follows the loaded bootstrap value when no week start is passed.
  client.bootstrapData = { general: { weekStart: 'sunday' } };
  assert.deepEqual(JSON.parse(JSON.stringify(client.periodBounds('week', '2026-10-13'))), { from: '2026-09-27', to: '2026-10-31' });
  client.bootstrapData = null;
  assert.deepEqual(JSON.parse(JSON.stringify(client.periodBounds('week', '2026-10-13'))), { from: '2026-09-28', to: '2026-11-01' });
});

test('weekly dashboard buckets follow the week start', () => {
  const context = loadAppsScript(['DateService.js', 'GeneralSettings.js', 'DashboardService.js'].map((name) => path.join(SRC, name)));
  // Only the fields the aggregation reads.
  const rows = [{ id: 't1', type: 'expense', date: '2026-10-11', amount: 10, status: 'active', commitState: 'committed' }, { id: 't2', type: 'expense', date: '2026-10-12', amount: 5, status: 'active', commitState: 'committed' }] as TransactionRow[];
  const monday = context.aggregateDashboard_(rows, context.getPeriod_('week', '2026-10-13', 'monday'));
  const sunday = context.aggregateDashboard_(rows, context.getPeriod_('week', '2026-10-13', 'sunday'));
  // Sunday 11 Oct closes the Monday week of 5 Oct but opens the Sunday week of 11 Oct.
  assert.deepEqual(JSON.parse(JSON.stringify(monday.series.map((item) => item.expense))), [0, 10, 5, 0, 0]);
  assert.deepEqual(JSON.parse(JSON.stringify(sunday.series.map((item) => item.expense))), [0, 0, 15, 0, 0]);
});

test('the server uses the saved timezone for today, timestamps and the receipt prompt, never a fixed zone', () => {
  const s = subject();
  const zones: string[] = [];
  s.context.Utilities.formatDate = (date, zone, pattern) => { if (pattern === 'XXX') return fakeOffset(date, zone); zones.push(zone); return '2026-10-19'; };
  s.context.appTimezone_();
  assert.equal(s.context.receiptToday_(), '2026-10-19');
  assert.deepEqual(zones, ['Asia/Bangkok']);
  s.context.updateGeneralSettings({ weekStart: 'monday', timezone: 'America/New_York', currency: 'THB' });
  zones.length = 0;
  s.context.receiptToday_();
  assert.deepEqual(zones, ['America/New_York']);
  assert.match((s.context.receiptUserPrompt_ as (categories: CategoryRow[], today: string, selectedBusinessId: string, timezone: string) => string)([], '2026-10-19', 'household', s.context.appTimezone_()), /Today's date is 2026-10-19 \(America\/New_York\)/);
  const source = ['TransactionService.js', 'MasterService.js', 'SavingsService.js', 'ReceiptService.js'].map((name) => fs.readFileSync(path.join(SRC, name), 'utf8')).join(' ');
  assert.doesNotMatch(source, /APP_TIMEZONE|'Asia\/Bangkok'/);
});

test('client today follows the loaded timezone, matching the server zone', () => {
  const client = vm.createContext({ console, Intl, Date: class extends Date { constructor(...args: (string | number | Date)[]) { super(...(args.length ? args : ['2026-10-19T20:30:00Z']) as [string | number | Date]); } static now() { return Date.parse('2026-10-19T20:30:00Z'); } }, setTimeout, clearTimeout });loadClientI18n(client);
  vm.runInContext(fs.readFileSync(path.resolve(import.meta.dirname, '../dist/ui/app.html'), 'utf8').replace(/<\/?script>/g, ''), client);
  // 20:30 UTC is already the 20th in Bangkok and Tokyo but still the 19th in New York and London.
  for (const [zone, today] of [[null, '2026-10-20'], ['Asia/Bangkok', '2026-10-20'], ['Asia/Tokyo', '2026-10-20'], ['America/New_York', '2026-10-19'], ['Europe/London', '2026-10-19']] as [string | null, string][]) {
    client.bootstrapData = zone ? { general: { timezone: zone } } : null;
    assert.equal(client.todayInAppTimezone(), today, String(zone));
  }
  assert.doesNotMatch(fs.readFileSync(path.resolve(import.meta.dirname, '../dist/ui/app.html'), 'utf8'), /timeZone: 'Asia\/Bangkok'/);
});

test('currencies default to Thai Baht, only offer at most two decimals and keep the original prompt by default', () => {
  const { context } = subject();
  assert.equal(context.generalSettingsFrom_({ currency: 'KWD' }).currency, 'THB');
  assert.equal(context.generalSettingsFrom_({ currency: 'jpy' }).currency, 'THB');
  assert.deepEqual(JSON.parse(JSON.stringify(context.generalSettingsFrom_({ currency: 'JPY' }).currencyFormat)), { symbol: '¥', decimals: 0, name: 'Japanese Yen', unit: 'JPY' });
  const options: AdminData['currencyOptions'] = JSON.parse(JSON.stringify((context.getAdminData() as ApiSuccess<AdminData>).data.currencyOptions));
  assert.equal(options[0].code, 'THB');
  assert.ok(options.every((item) => context.generalSettingsFrom_({ currency: item.code }).currencyFormat.decimals <= 2));
  assert.ok(!options.some((item) => ['KWD', 'BHD', 'OMR', 'JOD', 'TND'].includes(item.code)));
  const original = 'You extract structured data from Thai retail receipts.\nReturn ONLY a JSON object, no markdown fences, no explanation.\nThe receipt may be in Thai or English. Amounts are in Thai Baht (THB).\nIf a value cannot be read with confidence, use null for that field.\nNever invent a value that is not visible on the receipt.';
  assert.equal(context.receiptSystemPrompt_(context.appGeneralSettings_()), original);
  assert.match(context.receiptSystemPrompt_(context.generalSettingsFrom_({ currency: 'JPY' })), /Amounts are in Japanese Yen \(JPY\)\./);
});

test('the currency can change only while there are no transactions, deleted rows included', () => {
  const s = subject();
  assert.equal((s.context.getAdminData() as ApiSuccess<AdminData>).data.currencyLocked, false);
  assert.equal(s.context.updateGeneralSettings({ weekStart: 'monday', timezone: 'Asia/Bangkok', currency: 'JPY' }).ok, true);
  assert.equal(s.setting('currency'), 'JPY');
  assert.equal(s.context.updateGeneralSettings({ weekStart: 'monday', timezone: 'Asia/Bangkok', currency: 'THB' }).ok, true);
  s.context.withMasterLock_(() => s.context.appendRow_('transactions', { id: 't1', businessId: 'household', type: 'expense', date: '2026-10-01', amount: 10, status: 'deleted' }));
  assert.equal((s.context.getAdminData() as ApiSuccess<AdminData>).data.currencyLocked, true);
  const refused = s.context.updateGeneralSettings({ weekStart: 'sunday', timezone: 'Asia/Tokyo', currency: 'JPY' });
  assert.deepEqual([(refused as ApiFailure).error.code, (refused as ApiFailure).error.message], ['CURRENCY_LOCKED', 'มีรายการแล้ว ไม่สามารถเปลี่ยนสกุลเงินได้']);
  assert.deepEqual([s.setting('currency'), s.setting('week_start'), s.setting('timezone')], ['THB', 'monday', 'Asia/Bangkok']);
  // Other settings can still be saved when the currency stays the same.
  assert.equal(s.context.updateGeneralSettings({ weekStart: 'sunday', timezone: 'Asia/Tokyo', currency: 'THB' }).ok, true);
  assert.equal(s.setting('week_start'), 'sunday');
});

test('manual amounts follow the currency decimals', () => {
  const s = subject();
  const base: Omit<TransactionPayload, 'amount'> = { requestId: '11111111-1111-4111-8111-111111111111', type: 'expense', date: '2026-10-19', businessId: 'household', categoryId: 'hh_food', inputMethod: 'manual' };
  const code = (amount: string) => { try { s.context.validateTransactionPayload_({ ...base, amount }); return 'ok'; } catch (error) { return (error as AppError).code; } };
  assert.deepEqual(['120', '120.5', '120.55', '120.555'].map(code), ['ok', 'ok', 'ok', 'VALIDATION_ERROR']);
  s.context.updateGeneralSettings({ weekStart: 'monday', timezone: 'Asia/Bangkok', currency: 'JPY' });
  assert.deepEqual(['120', '120.5', '120.00'].map(code), ['ok', 'VALIDATION_ERROR', 'VALIDATION_ERROR']);
});

test('client money formatting follows the loaded currency and is unchanged for Thai Baht', () => {
  const client = vm.createContext({ console, Intl, Date, setTimeout, clearTimeout });loadClientI18n(client);
  vm.runInContext(fs.readFileSync(path.resolve(import.meta.dirname, '../dist/ui/app.html'), 'utf8').replace(/<\/?script>/g, ''), client);
  const server = subject().context;
  const formats = (code: string | null) => { client.bootstrapData = code ? { general: server.generalSettingsFrom_({ currency: code }) } : null; return [0, 1234, 1234.5, 1234.567].map((value) => client.formatMoney(value)); };
  assert.deepEqual(formats(null), ['฿0', '฿1,234', '฿1,234.50', '฿1,234.57']);
  assert.deepEqual(formats('THB'), ['฿0', '฿1,234', '฿1,234.50', '฿1,234.57']);
  assert.deepEqual(formats('JPY'), ['¥0', '¥1,234', '¥1,235', '¥1,235']);
  assert.deepEqual(formats('USD'), ['$0', '$1,234', '$1,234.50', '$1,234.57']);
});

test('any IANA zone can be saved, but names the runtime or Utilities.formatDate do not know are refused without writing', () => {
  const s = subject();
  for (const zone of ['America/Los_Angeles', 'Africa/Nairobi', 'Australia/Adelaide', 'Pacific/Auckland', 'America/St_Johns', 'Asia/Kathmandu', 'UTC']) {
    assert.equal(s.context.updateGeneralSettings({ weekStart: 'monday', timezone: zone, currency: 'THB' }).ok, true, zone);
    assert.equal(s.setting('timezone'), zone);
    assert.equal(s.context.appTimezone_(), zone);
  }
  s.context.updateGeneralSettings({ weekStart: 'monday', timezone: 'Asia/Bangkok', currency: 'THB' });
  for (const zone of ['Mars/Base', 'asia/tokyo', 'GMT+7', '+07:00', 'ICT', 'Asia/Tokyo; x', '../etc', '', 'Europe/' + 'A'.repeat(80), 42] as unknown[]) {
    assert.equal((s.context.updateGeneralSettings({ weekStart: 'monday', timezone: zone as string, currency: 'THB' }) as ApiFailure).error.code, 'VALIDATION_ERROR', String(zone));
  }
  // Utilities.formatDate silently uses GMT for zones it does not know; such a zone must not be saved.
  s.context.Utilities.formatDate = (date, zone, pattern) => pattern === 'XXX' ? (zone === 'Europe/Kyiv' ? 'Z' : fakeOffset(date, zone)) : '2026-10-19';
  assert.equal((s.context.updateGeneralSettings({ weekStart: 'monday', timezone: 'Europe/Kyiv', currency: 'THB' }) as ApiFailure).error.code, 'VALIDATION_ERROR');
  assert.equal(s.setting('timezone'), 'Asia/Bangkok');
  assert.equal(s.context.generalSettingsFrom_({ timezone: 'Pacific/Auckland' }).timezone, 'Pacific/Auckland');
  assert.equal(s.context.generalSettingsFrom_({ timezone: 'Mars/Base' }).timezone, 'Asia/Bangkok');
});

test('the owner saves the app language with the general settings; a payload without it leaves the language alone', () => {
  const s = subject();
  assert.equal(s.setting('language'), undefined);
  assert.equal(s.context.updateGeneralSettings({ weekStart: 'monday', timezone: 'Asia/Bangkok', currency: 'THB' }).ok, true);
  assert.equal(s.setting('language'), undefined);
  assert.equal(s.context.updateGeneralSettings({ weekStart: 'monday', timezone: 'Asia/Bangkok', currency: 'THB', language: 'ja' }).ok, true);
  assert.equal(s.setting('language'), 'ja');
  assert.equal((s.context.getBootstrap() as ApiSuccess<Bootstrap>).data.language, 'ja');
  for (const language of ['de', '', 'TH']) {
    assert.equal((s.context.updateGeneralSettings({ weekStart: 'sunday', timezone: 'Asia/Bangkok', currency: 'THB', language }) as ApiFailure).error.code, 'VALIDATION_ERROR', language);
  }
  assert.equal(s.setting('language'), 'ja');
  assert.equal(s.setting('week_start'), 'monday');
  s.context.withMasterLock_(() => s.context.appendRow_('users', { email: 'member@example.com', displayName: 'Member', role: 'member', active: true, createdAt: '2026-10-19' }));
  s.context.currentEmail = 'member@example.com';
  assert.equal((s.context.updateGeneralSettings({ weekStart: 'monday', timezone: 'Asia/Bangkok', currency: 'THB', language: 'en' }) as ApiFailure).error.code, 'UNAUTHORIZED');
  assert.equal(s.setting('language'), 'ja');
});
