import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { loadAppsScript } from './helpers/apps-script-env.ts';
import { addWorkshop } from './helpers/workshop.ts';
import { FakeSpreadsheet, createSheetsService, createSpreadsheetApp } from './helpers/fake-spreadsheet.ts';

// The saves read the sheets in one batchGet and write the line rows together (P9). The rows they write must be exactly
// what the sheet-by-sheet reads and the row-by-row writes produced. COMPARE_DIST may name another build (for example the
// build of main before the change) to compare against it as well.
const DIST = path.resolve(import.meta.dirname, '..', 'dist');
const FILES = ['Config.js', 'SheetRepo.js', 'ApiResponse.js', 'AuthService.js', 'MasterService.js', 'SavingsService.js', 'GeneralSettings.js', 'AiProviders.js',
  'AiProviderAnthropic.js', 'AiProviderGemini.js', 'AiProviderOpenAiCompat.js', 'DateService.js', 'ReceiptCalculation.js', 'ReceiptService.js', 'TransactionService.js', 'DashboardService.js'];

interface DriveFile { id: string; name: string; trashed: boolean; getId(): string; getUrl(): string; setTrashed(value: boolean): void }
interface DriveFolder { id: string; name: string; folders: DriveFolder[]; files: DriveFile[] }

function subject(dist: string, withSheets: boolean) {
  const spreadsheet = new FakeSpreadsheet();
  let sequence = 0;
  const byId: Record<string, unknown> = {};
  const folder = (name: string): DriveFolder & Record<string, unknown> => {
    const created: DriveFolder & Record<string, unknown> = { id: `folder-${++sequence}`, name, folders: [], files: [],
      getId() { return created.id; },
      getFoldersByName(wanted: string) { const found = created.folders.filter((item) => item.name === wanted); return { hasNext: () => found.length > 0, next: () => found.shift() }; },
      createFolder(child: string) { const made = folder(child); created.folders.push(made); return made; },
      createFile(blob: { name: string }) {
        const file: DriveFile = { id: `file-${++sequence}`, name: blob.name, trashed: false, getId: () => file.id, getUrl: () => `https://drive.test/${file.id}`, setTrashed(value) { file.trashed = value; } };
        created.files.push(file); return file;
      } };
    byId[created.id] = created;
    return created;
  };
  const root = folder('receipts');
  byId.root = root;
  let uuid = 0;
  const logs: string[] = [];
  const context = loadAppsScript(FILES.map((name) => path.join(dist, name)), {
    SpreadsheetApp: createSpreadsheetApp(spreadsheet), ...(withSheets ? { Sheets: createSheetsService(spreadsheet) } : {}),
    Session: { getActiveUser: () => ({ getEmail: () => 'owner@example.com' }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    DriveApp: { getFolderById: (id: string) => byId[id] },
    Utilities: { getUuid: () => `00000000-0000-4000-8000-${String(++uuid).padStart(12, '0')}`,
      formatDate: (_date: Date, _zone: string, format: string) => (format === 'yyyy-MM-dd' ? '2026-09-10' : '2026-09-10T12:00:00+07:00'),
      newBlob: (bytes: unknown, mime: string, name: string) => ({ bytes, mime, name }), base64Decode: (value: string) => value },
    console: { log: (line: string) => logs.push(line), error() {}, warn() {} }
  });
  context.initializeSheets_(); addWorkshop(context); context.updateRow_('settings', 'drive_root_folder_id', { value: 'root' });
  return { context, spreadsheet, root, logs };
}

const image = (base64: string) => ({ base64, mimeType: 'image/jpeg' });
const line = (lineNo: number, name: string, businessId: string, categoryId: string, satang: number, quantity = 1) =>
  ({ lineNo, name, quantity, unitPriceSatang: satang / quantity, baseAmountSatang: satang, discountSatang: 0, taxSatang: 0, taxMode: 'none', businessId, categoryId, finalAmountSatang: satang, source: 'ai' });
const summary = (satang: number) => ({ paymentTotalSatang: satang, receiptDiscountSatang: 0, receiptTaxSatang: 0, receiptTaxMode: 'none', roundingSatang: 0 });
const base = { type: 'expense', date: '2026-09-10', vendor: 'ร้าน', note: '', paymentMethod: 'cash', businessId: 'household', categoryId: 'hh_food', aiConfidence: 0.8, aiModel: 'test-model' };
const requestId = (n: number) => `123e4567-e89b-42d3-a456-42661417400${n}`;

// Every kind of save the change touches, in order; each step's reply is kept to compare too.
function runScenario(dist: string, withSheets: boolean) {
  const { context, spreadsheet, root, logs } = subject(dist, withSheets);
  const replies: unknown[] = [];
  const keep = <T>(reply: T): T => { replies.push(JSON.parse(JSON.stringify(reply))); return reply; };
  const ok = <T>(reply: ApiResponse<T>): T => { keep(reply); assert.equal(reply.ok, true, JSON.stringify(reply)); return (reply as ApiSuccess<T>).data; };
  const lines = [line(1, 'สินค้า', 'household', 'hh_food', 10000, 2), line(2, 'วัตถุดิบ', 'workshop', 'ws_materials', 5000), line(3, 'ข้าว', 'household', 'hh_food', 2500)];
  // 1. Two images, three lines over two businesses.
  const mixed = ok(context.createTransaction({ ...base, requestId: requestId(1), amount: 175, inputMethod: 'photo', images: [image('image-one'), image('image-two')], receiptSummary: summary(17500), items: lines } as unknown as TransactionPayload)) as SavedTransaction;
  // The same request again changes nothing.
  ok(context.createTransaction({ ...base, requestId: requestId(1), amount: 175, inputMethod: 'photo', images: [image('image-one'), image('image-two')], receiptSummary: summary(17500), items: lines } as unknown as TransactionPayload));
  // 2. Installments on a card.
  ok(context.createTransaction({ ...base, requestId: requestId(2), amount: 100, paymentMethod: 'card', installmentMonths: 3, inputMethod: 'photo', image: image('image-three'), receiptSummary: summary(10000), items: [line(1, 'พัดลม', 'household', 'hh_food', 10000)] } as unknown as TransactionPayload));
  // 3. A manual entry with text Sheets would turn into a date or a number, then a photo added to it.
  const manual = ok(context.createTransaction({ ...base, requestId: requestId(3), amount: 107, vendor: '7-11', note: '0012', inputMethod: 'manual' } as unknown as TransactionPayload)) as SavedTransaction;
  const manualRow = context.findById_('transactions', manual.id)!;
  ok(context.updateTransaction(manual.id, { expectedUpdatedAt: manualRow.updatedAt, businessId: 'household', type: 'expense', date: '2026-09-10', amount: 107, categoryId: 'hh_food', vendor: '7-11', note: '0012', paymentMethod: 'cash',
    receiptSummary: summary(10700), items: [line(1, 'ขนม', 'household', 'hh_food', 10700)], image: image('image-four'), aiConfidence: 0.8, aiModel: 'test-model' } as unknown as TransactionPatch));
  // 4. The mixed receipt edited: new lines, the first image kept and one added.
  const parent = () => context.findById_('receipts', mixed.receiptId)!;
  const { aiConfidence: _confidence, aiModel: _model, ...fields } = base;
  const edit = (extra: object) => ({ ...fields, amount: 175, receiptSummary: summary(17500), expectedUpdatedAt: parent().updatedAt, ...extra });
  ok(context.updateTransaction(mixed.id, edit({ items: [line(1, 'สินค้า', 'household', 'hh_food', 15000), line(2, 'วัตถุดิบ', 'workshop', 'ws_materials', 2500)],
    receiptImages: { keep: [String(parent().receiptFileId).split(',')[0]], add: [image('image-five')] } }) as unknown as TransactionPatch));
  // 5. Every image taken off; the lines stay.
  ok(context.updateTransaction(mixed.id, edit({ items: [line(1, 'สินค้า', 'household', 'hh_food', 17500)], receiptImages: { keep: [], add: [] } }) as unknown as TransactionPatch));
  // 6. The receipt added to the manual entry deleted.
  ok(context.deleteTransaction(manual.id, context.findById_('transactions', manual.id)!.updatedAt));
  const files = (folder: DriveFolder, at: string): unknown[] => (folder.files.map((file) => [at + '/' + file.name, file.id, file.trashed]) as unknown[])
    .concat(...folder.folders.map((child) => files(child, at + '/' + child.name)));
  const sheets = spreadsheet.getSheets().map((sheet) => ({ name: sheet.name, values: JSON.parse(JSON.stringify(sheet.values)), formats: sheet.cellFormats }));
  return { replies, sheets, files: files(root, ''), logs };
}

test('the batched reads write exactly what the sheet-by-sheet reads wrote', () => {
  const batched = runScenario(DIST, true);
  const oneByOne = runScenario(DIST, false);
  assert.deepEqual(batched.replies, oneByOne.replies);
  assert.deepEqual(batched.sheets, oneByOne.sheets);
  assert.deepEqual(batched.files, oneByOne.files);
});

test('every save logs one timing line with stage times and nothing from the entry', () => {
  const { logs } = runScenario(DIST, true);
  const timings = logs.map((entry) => JSON.parse(entry)).filter((entry) => entry.event === 'save_timing');
  // Four creates and three edits; deleting is not timed.
  assert.equal(timings.length, 7);
  timings.forEach((entry) => {
    assert.deepEqual(Object.keys(entry).sort(), ['event', 'fn', 'stages', 'totalMs']);
    assert.ok(Object.values(entry.stages).every((ms) => typeof ms === 'number'));
  });
  assert.ok(timings.some((entry) => entry.stages.images !== undefined && entry.stages.rows !== undefined));
  assert.ok(!logs.join('\n').match(/ร้าน|7-11|0012|owner@example\.com|file-|image-/));
});

if (process.env.COMPARE_DIST) {
  test('the saves write exactly what the build in COMPARE_DIST writes', () => {
    const now = runScenario(DIST, true);
    const before = runScenario(path.resolve(process.env.COMPARE_DIST!), true);
    assert.deepEqual(now.replies, before.replies);
    assert.deepEqual(now.sheets, before.sheets);
    assert.deepEqual(now.files, before.files);
  });
}

test('appendRows_ writes the same values and formats as appendRow_ row by row', () => {
  const rows = [
    { id: 'a', businessId: 'household', type: 'expense', date: '2026-09-10', amount: 12.5, vendor: '7-11', note: '0012', status: 'active', hasLineItems: false },
    { id: 'b', businessId: 'household', type: 'income', date: '2026-09-11', amount: 3, vendor: '', note: 'x', status: 'active', hasLineItems: true }
  ];
  const together = subject(DIST, true);
  const oneByOne = subject(DIST, true);
  together.context.appendRows_('transactions', rows as never);
  rows.forEach((row) => oneByOne.context.appendRow_('transactions', row as never));
  const sheet = (spreadsheet: FakeSpreadsheet) => spreadsheet.getSheetByName('transactions')!;
  assert.deepEqual(sheet(together.spreadsheet).values, sheet(oneByOne.spreadsheet).values);
  assert.deepEqual(sheet(together.spreadsheet).cellFormats, sheet(oneByOne.spreadsheet).cellFormats);
});

test('a read made during a save sees the save\'s own earlier write', () => {
  const { context } = subject(DIST, true);
  const seen = context.withBatchReads_(['businesses'], () => {
    context.updateRow_('businesses', 'household', { nameTh: 'บ้าน' });
    return context.readAll_('businesses').find((row) => row.id === 'household')!.nameTh;
  });
  assert.equal(seen, 'บ้าน');
});

test('a receipt of several stores keeps every store name joined with " / ", on save and on edit', () => {
  const { context } = subject(DIST, true);
  const vendor = 'North Mall / Corner.Store / Bloomly';
  const lines = [line(1, 'เสื้อ', 'household', 'hh_food', 10000), line(2, 'กางเกง', 'household', 'hh_food', 5000)];
  const saved = context.createTransaction({ ...base, vendor, requestId: requestId(7), amount: 150, inputMethod: 'photo', images: [image('a'), image('b')], receiptSummary: summary(15000), items: lines } as unknown as TransactionPayload);
  assert.equal(saved.ok, true, JSON.stringify(saved));
  const id = (saved as ApiSuccess<SavedTransaction>).data.id;
  const receiptId = (saved as ApiSuccess<SavedTransaction>).data.receiptId!;
  const vendors = () => [context.findById_('receipts', receiptId)!.vendor].concat(context.readAll_('transactions').filter((row: TransactionRow) => row.receiptId === receiptId && row.status === 'active').map((row: TransactionRow) => row.vendor));
  assert.deepEqual(vendors(), [vendor, vendor]);
  const { aiConfidence: _confidence, aiModel: _model, ...fields } = base;
  const edited = vendor + ' / TONIO';
  const reply = context.updateTransaction(id, { ...fields, vendor: edited, note: 'แก้', amount: 150, receiptSummary: summary(15000), items: lines, expectedUpdatedAt: context.findById_('receipts', receiptId)!.updatedAt, savingsGoalId: '' } as unknown as TransactionPatch);
  assert.equal(reply.ok, true, JSON.stringify(reply));
  assert.deepEqual(vendors(), [edited, edited]);
});
