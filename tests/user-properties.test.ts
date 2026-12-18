import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { loadAppsScript } from './helpers/apps-script-env.ts';
import { FakeSpreadsheet, createSheetsService } from './helpers/fake-spreadsheet.ts';

// P9-M4 (docs/design/hosted-app.md 2-3): in the hosted app every user runs the same project, so the data spreadsheet and
// the AI keys live in each user's UserProperties and Script Properties are never read.
const root = path.resolve(import.meta.dirname, '..');
const FILES = ['Config.js', 'SheetRepo.js', 'ApiResponse.js', 'AuthService.js', 'MasterService.js', 'SavingsService.js', 'GeneralSettings.js', 'AiProviders.js', 'AiProviderAnthropic.js', 'AiProviderGemini.js', 'AiProviderOpenAiCompat.js', 'DateService.js', 'ReceiptCalculation.js', 'TransactionService.js', 'DashboardService.js', 'SheetProtection.js'].map((name) => path.join(root, 'dist', name));

interface FakeFile { getId(): string; isTrashed(): boolean; getMimeType(): string; getOwner(): { getEmail(): string } }

// One execution of the app as `email`. `stores` holds every user's UserProperties; `spreadsheets` every spreadsheet by id;
// `bound` is the container (null for a standalone project, as the hosted app is).
function run(email: string, world: { stores: Record<string, Record<string, string>>; spreadsheets: Record<string, FakeSpreadsheet>; files?: FakeFile[]; bound?: FakeSpreadsheet | null; created?: string[] }) {
  const store = world.stores[email] || (world.stores[email] = {});
  let scriptReads = 0;
  const logs: string[] = [];
  const context = loadAppsScript(FILES, {
    SpreadsheetApp: {
      getActiveSpreadsheet: () => world.bound === undefined ? null : world.bound,
      openById: (id: string) => { if (world.spreadsheets[id]) return world.spreadsheets[id]; throw new Error('no access'); },
      create: () => { const id = 'made-' + (world.created!.length + 1); const made = new FakeSpreadsheet(); made.getId = () => id; made.insertSheet('Sheet1'); world.spreadsheets[id] = made; world.created!.push(id); return made; },
      ProtectionType: { SHEET: 'SHEET', RANGE: 'RANGE' }
    },
    Sheets: createSheetsService(new FakeSpreadsheet()),
    PropertiesService: {
      getUserProperties: () => ({ getProperty: (key: string) => (Object.prototype.hasOwnProperty.call(store, key) ? store[key] : null), setProperty: (key: string, value: string) => { store[key] = value; }, deleteProperty: (key: string) => { delete store[key]; } }),
      getScriptProperties: () => { scriptReads += 1; return { getProperty: () => 'script-secret-0123456789abcdef', setProperty() {}, deleteProperty() {} }; }
    },
    DriveApp: {
      getFilesByName: () => { const files = [...(world.files || [])]; return { hasNext: () => files.length > 0, next: () => files.shift()! }; },
      getRootFolder: () => ({ createFolder: (name: string) => ({ getId: () => name + '-id', createFolder: (child: string) => ({ getId: () => child + '-id' }) }) }),
      getFileById: () => ({ moveTo() {} })
    },
    MimeType: { GOOGLE_SHEETS: 'application/vnd.google-apps.spreadsheet' },
    Session: { getActiveUser: () => ({ getEmail: () => email }), getEffectiveUser: () => ({ getEmail: () => email }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }), getUserLock: () => ({ waitLock() {}, releaseLock() {} }) },
    Utilities: { getUuid: () => 'uuid', formatDate: () => '2026-12-18T12:00:00+07:00' },
    console: { log: (text: unknown) => logs.push(String(text)), warn() {}, error: (text: unknown) => logs.push(String(text)) }
  });
  return { context, store, logs, scriptReads: () => scriptReads };
}

function household(owner: string): FakeSpreadsheet {
  const spreadsheet = new FakeSpreadsheet();
  const users = spreadsheet.insertSheet('users');
  users.values = [['email', 'displayName', 'role', 'active', 'createdAt'], [owner, owner, 'owner', true, '']];
  return spreadsheet;
}

const sheetFile = (id: string, owner: string): FakeFile => ({ getId: () => id, isTrashed: () => false, getMimeType: () => 'application/vnd.google-apps.spreadsheet', getOwner: () => ({ getEmail: () => owner }) });

test('each user opens the data spreadsheet in their own user property', () => {
  const world = { stores: { 'a@example.com': { DATA_SPREADSHEET_ID: 'a-data' }, 'b@example.com': { DATA_SPREADSHEET_ID: 'b-data' } }, spreadsheets: { 'a-data': household('a@example.com'), 'b-data': household('b@example.com') } };
  const a = run('a@example.com', world);
  const b = run('b@example.com', world);
  assert.equal(a.context.dataSpreadsheet_(), world.spreadsheets['a-data']);
  assert.equal(b.context.dataSpreadsheet_(), world.spreadsheets['b-data']);
  assert.equal(a.scriptReads() + b.scriptReads(), 0);
});

test('a user without a data spreadsheet in a standalone project gets SETUP_REQUIRED, never someone else\'s or the script\'s', () => {
  const world = { stores: { 'a@example.com': { DATA_SPREADSHEET_ID: 'a-data' } }, spreadsheets: { 'a-data': household('a@example.com') } };
  const b = run('b@example.com', world);
  const result = b.context.getBootstrap();
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'SETUP_REQUIRED');
  assert.equal(b.scriptReads(), 0);
});

test('an API key is stored for the user who registered it and another user cannot read it', () => {
  const world = { stores: {}, spreadsheets: {} };
  const a = run('a@example.com', world);
  a.context.PropertiesService.getUserProperties().setProperty('ANTHROPIC_API_KEY', 'sk-ant-a-secret-key-1234');
  assert.equal(a.context.aiApiKey_('anthropic'), 'sk-ant-a-secret-key-1234');
  const b = run('b@example.com', world);
  assert.equal(b.context.aiApiKey_('anthropic'), '');
  assert.deepEqual(JSON.parse(JSON.stringify(b.context.aiProviderSummaries_().find((item) => item.id === 'anthropic'))), { id: 'anthropic', label: 'Anthropic', registered: false, last4: '' });
  assert.equal(a.scriptReads() + b.scriptReads(), 0);
});

test('setupOpenPockets in a standalone project makes the runner their own data spreadsheet and keeps it in their user property', () => {
  const world = { stores: {}, spreadsheets: {} as Record<string, FakeSpreadsheet>, created: [] as string[] };
  const a = run('a@example.com', world);
  assert.equal(a.context.setupOpenPockets().ok, true);
  assert.deepEqual(world.created, ['made-1']);
  assert.equal(a.store.DATA_SPREADSHEET_ID, 'made-1');
  assert.deepEqual(world.spreadsheets['made-1'].getSheetByName('users')!.values.slice(1).map((row: unknown[]) => row.slice(0, 3)), [['a@example.com', 'a@example.com', 'owner']]);
  assert.equal(a.scriptReads(), 0);
});

test('setupOpenPockets connects the runner\'s own OpenPockets data instead of making a second one', () => {
  // A data spreadsheet made by an earlier setup (full schema), found again by name after the user property is gone.
  const earlier = { stores: {}, spreadsheets: {} as Record<string, FakeSpreadsheet>, created: [] as string[] };
  run('a@example.com', earlier).context.setupOpenPockets();
  const world = { stores: {}, spreadsheets: { 'made-1': earlier.spreadsheets['made-1'] }, files: [sheetFile('made-1', 'a@example.com')], created: [] as string[] };
  const a = run('a@example.com', world);
  assert.equal(a.context.setupOpenPockets().ok, true);
  assert.deepEqual(world.created, []);
  assert.equal(a.store.DATA_SPREADSHEET_ID, 'made-1');
});

test('setupOpenPockets never connects a spreadsheet owned by someone else, even one that lists the runner as an owner', () => {
  const trap = household('victim@example.com');
  const world = { stores: {}, spreadsheets: { trap: trap }, files: [sheetFile('trap', 'attacker@example.com')], created: [] as string[] };
  const victim = run('victim@example.com', world);
  assert.equal(victim.context.setupOpenPockets().ok, true);
  assert.deepEqual(world.created, ['made-1']);
  assert.equal(victim.store.DATA_SPREADSHEET_ID, 'made-1');
});

test('a stored id that no longer opens is dropped and setup connects or makes one again', () => {
  const world = { stores: { 'a@example.com': { DATA_SPREADSHEET_ID: 'gone' } }, spreadsheets: {}, created: [] as string[] };
  const a = run('a@example.com', world);
  assert.equal(a.context.setupOpenPockets().ok, true);
  assert.equal(a.store.DATA_SPREADSHEET_ID, 'made-1');
});

test('logs never carry emails or long tokens such as file ids and API keys', () => {
  const a = run('a@example.com', { stores: {}, spreadsheets: {} });
  const text = a.context.logSafe_('Error: user a.person+x@example.co.th opened 1jEZWkz0LYifTC4i1EqvKJ1WpCYYlpwdNIrwBqUyikfQ with sk-ant-api03-abcdefghijklmnop1234 in inspectMasterSheetProtection');
  assert.equal(text, 'Error: user <email> opened <token> with <token> in inspectMasterSheetProtection');
  const failed = run('a@example.com', { stores: {}, spreadsheets: {} });
  failed.context.apiCall_(() => { throw new Error('Exception: cannot open 1jEZWkz0LYifTC4i1EqvKJ1WpCYYlpwdNIrwBqUyikfQ for a@example.com'); });
  assert.deepEqual(failed.logs, ['Error: Exception: cannot open <token> for <email>']);
});

test('the server source never reads Script Properties or the script-wide cache, and the receipt writer is gone', () => {
  const src = path.join(root, 'src');
  const files = fs.readdirSync(src).filter((name) => name.endsWith('.ts'));
  for (const name of files) {
    const source = fs.readFileSync(path.join(src, name), 'utf8');
    assert.doesNotMatch(source, /getScriptProperties|getScriptCache|RECEIPT_WRITER_/, name);
  }
  assert.equal(files.includes('ReceiptWriter.ts'), false);
});
