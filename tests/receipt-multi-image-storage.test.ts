import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { loadAppsScript } from './helpers/apps-script-env.ts';
import { FakeSpreadsheet, createSpreadsheetApp } from './helpers/fake-spreadsheet.ts';
const src = (name: string) => path.resolve(import.meta.dirname, '..', 'dist', name);

// A receipt with 1-3 images (#9), saved as the signed-in user, and the edits of a saved receipt's images, including
// removing every image while the lines stay (e). The images are kept in the image columns joined with ',' in attach order.
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString('base64');
const JPEG2 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 4, 5, 6]).toString('base64');
const JPEG3 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 7, 8, 9]).toString('base64');

interface FakeFile { id: string; name: string; base64: string; trashed: boolean; getId(): string; getUrl(): string; setTrashed(value: boolean): void }
interface FakeFolder { id: string; name: string; folders: FakeFolder[]; files: FakeFile[]; getId(): string; getFoldersByName(name: string): { hasNext(): boolean; next(): FakeFolder }; createFolder(name: string): FakeFolder; createFile(blob: { bytes: number[]; name: string }): FakeFile }

function makeDrive(failOnCreate?: () => boolean) {
  let sequence = 0;
  const byId: Record<string, FakeFolder | FakeFile> = {};
  const folder = (name: string): FakeFolder => {
    const created: FakeFolder = { id: 'folder-' + (++sequence), name, folders: [], files: [],
      getId() { return this.id; },
      getFoldersByName(wanted) { const found = this.folders.filter((item) => item.name === wanted); return { hasNext: () => found.length > 0, next: () => found.shift()! }; },
      createFolder(child) { const made = folder(child); this.folders.push(made); return made; },
      createFile(blob) {
        if (failOnCreate && failOnCreate()) throw new Error('Drive failure');
        const file: FakeFile = { id: 'file-' + (++sequence), name: blob.name, base64: Buffer.from(blob.bytes.map((b) => b & 255)).toString('base64'), trashed: false,
          getId() { return this.id; }, getUrl() { return 'https://drive.test/' + this.id; }, setTrashed(value) { this.trashed = value; } };
        byId[file.id] = file; this.files.push(file); return file;
      } };
    byId[created.id] = created;
    return created;
  };
  const root = folder('receipts');
  return { root, byId };
}
const allFiles = (folder: FakeFolder): FakeFile[] => [...folder.files, ...folder.folders.flatMap(allFiles)];

function subject(failOnCreate?: () => boolean) {
  const spreadsheet = new FakeSpreadsheet();
  spreadsheet.getId = () => 'multi-image-sheet';
  const drive = makeDrive(failOnCreate);
  let uuid = 0;
  const context = loadAppsScript(['Config.js', 'SheetRepo.js', 'ApiResponse.js', 'AuthService.js', 'MasterService.js', 'SavingsService.js', 'GeneralSettings.js', 'AiProviders.js', 'AiProviderAnthropic.js', 'AiProviderGemini.js', 'AiProviderOpenAiCompat.js', 'DateService.js', 'ReceiptCalculation.js', 'TransactionService.js', 'DashboardService.js', 'ReceiptService.js'].map(src), {
    SpreadsheetApp: createSpreadsheetApp(spreadsheet), Session: { getActiveUser: () => ({ getEmail: (): string => 'owner@example.com' }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    DriveApp: { getFolderById: (id: string) => drive.byId[id] },
    Utilities: { getUuid: () => 'uuid-' + (++uuid), formatDate: (_date: Date, _tz: string, format: string): string => format === 'yyyy-MM-dd' ? '2026-09-10' : '2026-09-10T12:00:00+07:00',
      newBlob: (bytes: number[], _mime: string, name: string) => ({ bytes, name }), base64Decode: (value: string) => Array.from(Buffer.from(value, 'base64')) },
    console: { log() {}, warn() {}, error() {} }
  });
  context.initializeSheets_();
  context.updateRow_('settings', 'drive_root_folder_id', { value: drive.root.id });
  return { context, drive };
}

/** A receipt payload whose summary and lines the test reads back. */
type ReceiptPayload = TransactionPayload & { receiptSummary: ReceiptSummary; items: ReceiptLineItem[] };
// Its lines have no businessId, which ReceiptLineItem requires: the server takes the payload's (TransactionService.ts).
const detailedMulti = {
  requestId: '123e4567-e89b-42d3-a456-426614174000', businessId: 'household', type: 'expense', date: '2026-09-10', amount: 100, categoryId: 'hh_food', vendor: 'ร้าน',
  paymentMethod: 'cash', inputMethod: 'photo', images: [{ base64: JPEG, mimeType: 'image/jpeg' }, { base64: JPEG2, mimeType: 'image/jpeg' }],
  receiptSummary: { paymentTotalSatang: 10000, receiptDiscountSatang: 0, receiptTaxSatang: 0, receiptTaxMode: 'none', roundingSatang: 0 },
  items: [
    { lineNo: 1, name: 'น้ำ', quantity: 1, unitPriceSatang: 5000, baseAmountSatang: 5000, discountSatang: 0, taxSatang: 0, taxMode: 'none', categoryId: 'hh_food', finalAmountSatang: 5000, source: 'ai' },
    { lineNo: 2, name: 'น้ำ', quantity: 1, unitPriceSatang: 5000, baseAmountSatang: 5000, discountSatang: 0, taxSatang: 0, taxMode: 'none', categoryId: 'hh_food', finalAmountSatang: 5000, source: 'ai' }
  ]
} as ReceiptPayload & { images: ReceiptImage[] };

function editPatch(current: { updatedAt: string } | null, receiptImages: ReceiptImagesEdit): TransactionPatch {
  const { requestId, inputMethod, image, images, aiConfidence, aiModel, ...fields } = detailedMulti;
  return { ...fields, expectedUpdatedAt: current!.updatedAt, receiptImages };
}
const activeLines = (context: ReturnType<typeof subject>['context'], receiptId: string | undefined) =>
  context.readAll_('receipt_items').filter((item) => item.receiptId === receiptId && item.status === 'active').length;

test('two images are saved in attach order, with their ids and urls joined in the image columns', () => {
  const { context, drive } = subject();
  const saved = context.createTransaction(detailedMulti);
  assert.equal(saved.ok, true, JSON.stringify((saved as ApiFailure).error));
  const files = allFiles(drive.root);
  assert.deepEqual(files.map((file) => file.base64), [JPEG, JPEG2]);
  assert.deepEqual(files.map((file) => file.name), ['2026-09-10_' + (saved as ApiSuccess<SavedTransaction>).data.receiptId + '.jpg', '2026-09-10_' + (saved as ApiSuccess<SavedTransaction>).data.receiptId + '_2.jpg']);
  const receipt = context.findById_('receipts', (saved as ApiSuccess<SavedTransaction>).data.receiptId)!;
  assert.equal(receipt.receiptFileId, files.map((file) => file.id).join(','));
  assert.equal(receipt.receiptUrl, files.map((file) => file.getUrl()).join(','));
  assert.equal(context.findById_('transactions', (saved as ApiSuccess<SavedTransaction>).data.id)!.receiptUrl, receipt.receiptUrl);
  // Two identical lines (the same product bought twice) are both kept.
  assert.equal(activeLines(context, receipt.id), 2);
});

test('when the second image fails, the first is trashed and no row is written; a retry saves both', () => {
  let creates = 0; let fail = true;
  const { context, drive } = subject(() => ++creates === 2 && fail);
  const failed = context.createTransaction(detailedMulti) as ApiFailure;
  assert.equal(failed.error.code, 'RECEIPT_STORAGE_ACCESS');
  assert.deepEqual(allFiles(drive.root).map((file) => file.trashed), [true]);
  assert.equal(context.readAll_('receipts').length + context.readAll_('transactions').length + context.readAll_('receipt_items').length, 0);
  fail = false;
  const retried = context.createTransaction(detailedMulti) as ApiSuccess<SavedTransaction>;
  assert.equal(retried.ok, true);
  const live = allFiles(drive.root).filter((file) => !file.trashed);
  assert.equal(live.length, 2);
  assert.equal(context.findById_('receipts', retried.data.receiptId)!.receiptFileId, live.map((file) => file.id).join(','));
});

test('a sheet failure after both uploads trashes both images', () => {
  const { context, drive } = subject();
  const append = context.appendRow_;
  context.appendRow_ = ((name: SheetName, row: Record<string, unknown>) => { if (name === 'transactions') throw new Error('sheet failure'); return append(name, row); }) as typeof context.appendRow_;
  const { receiptSummary, items, ...photoOnly } = detailedMulti;
  assert.equal(context.createTransaction(photoOnly as TransactionPayload).ok, false);
  assert.deepEqual(allFiles(drive.root).map((file) => file.trashed), [true, true]);
});

test('more than three images, a non-JPEG image or images on a manual entry are refused before any upload', () => {
  const { context, drive } = subject();
  const four = Array(4).fill({ base64: JPEG, mimeType: 'image/jpeg' });
  assert.equal((context.createTransaction({ ...detailedMulti, images: four }) as ApiFailure).error.code, 'VALIDATION_ERROR');
  assert.equal((context.createTransaction({ ...detailedMulti, images: [{ base64: JPEG, mimeType: 'image/png' }] }) as ApiFailure).error.code, 'VALIDATION_ERROR');
  assert.equal((context.createTransaction({ ...detailedMulti, inputMethod: 'manual' }) as ApiFailure).error.code, 'VALIDATION_ERROR');
  assert.equal(allFiles(drive.root).length, 0);
});

test('editing a saved receipt removes and adds images, keeping the order and leaving removed files in Drive', () => {
  const { context, drive } = subject();
  const saved = (context.createTransaction(detailedMulti) as ApiSuccess<SavedTransaction>).data;
  const before = context.findById_('receipts', saved.receiptId);
  const [first, second] = before!.receiptFileId.split(',');
  const result = context.updateTransaction(saved.id, editPatch(before, { keep: [second], add: [{ base64: JPEG3, mimeType: 'image/jpeg' }] }));
  assert.equal(result.ok, true, JSON.stringify((result as ApiFailure).error));
  const after = context.findById_('receipts', saved.receiptId)!;
  const added = allFiles(drive.root).find((file) => file.base64 === JPEG3)!;
  assert.equal(after.receiptFileId, [second, added.id].join(','));
  assert.equal(after.receiptUrl, ['https://drive.test/' + second, added.getUrl()].join(','));
  assert.equal(context.findById_('transactions', saved.id)!.receiptFileId, after.receiptFileId);
  assert.equal((drive.byId[first] as FakeFile).trashed, false);
});

test('an image edit refuses unknown or repeated ids, or more than three', () => {
  const { context, drive } = subject();
  const saved = (context.createTransaction(detailedMulti) as ApiSuccess<SavedTransaction>).data;
  const current = context.findById_('receipts', saved.receiptId);
  const [first, second] = current!.receiptFileId.split(',');
  const extra = { base64: JPEG3, mimeType: 'image/jpeg' };
  for (const edit of [{ keep: ['file-999'], add: [] }, { keep: [first, first], add: [] }, { keep: [first, second], add: [extra, extra] }] as ReceiptImagesEdit[]) {
    assert.equal((context.updateTransaction(saved.id, editPatch(current, edit)) as ApiFailure).error?.code, 'VALIDATION_ERROR');
  }
  assert.equal(allFiles(drive.root).length, 2);
  assert.equal(context.findById_('receipts', saved.receiptId)!.receiptFileId, current!.receiptFileId);
});

test('removing every image keeps the receipt and its lines without a picture', () => {
  const { context, drive } = subject();
  const saved = (context.createTransaction(detailedMulti) as ApiSuccess<SavedTransaction>).data;
  const current = context.findById_('receipts', saved.receiptId);
  const lines = activeLines(context, saved.receiptId);
  assert.equal(context.updateTransaction(saved.id, editPatch(current, { keep: [], add: [] })).ok, true);
  const after = context.findById_('receipts', saved.receiptId)!;
  assert.deepEqual([after.status, after.receiptFileId, after.receiptUrl], ['active', '', '']);
  assert.equal(activeLines(context, saved.receiptId), lines);
  assert.ok(context.readAll_('transactions').filter((row) => row.receiptId === saved.receiptId && row.status === 'active').every((row) => row.receiptFileId === '' && row.receiptUrl === ''));
  // The removed images stay in Drive, as images of deleted records do.
  assert.deepEqual(allFiles(drive.root).map((file) => file.trashed), [false, false]);
});

test('removing every image is refused when no lines are sent, or the lines are empty', () => {
  const { context } = subject();
  const saved = (context.createTransaction(detailedMulti) as ApiSuccess<SavedTransaction>).data;
  const current = context.findById_('receipts', saved.receiptId);
  const lines = activeLines(context, saved.receiptId);
  const { items, ...withoutItems } = editPatch(current, { keep: [], add: [] });
  for (const patch of [{ ...withoutItems, items: [] }, withoutItems] as TransactionPatch[]) {
    assert.equal((context.updateTransaction(saved.id, patch) as ApiFailure).error?.code, 'VALIDATION_ERROR');
  }
  const after = context.findById_('receipts', saved.receiptId)!;
  assert.deepEqual([after.status, after.receiptFileId, after.updatedAt], ['active', current!.receiptFileId, current!.updatedAt]);
  assert.equal(activeLines(context, saved.receiptId), lines);
});

test('a receipt with no image left takes a new photo as an image edit and keeps its lines', () => {
  const { context, drive } = subject();
  const saved = (context.createTransaction(detailedMulti) as ApiSuccess<SavedTransaction>).data;
  assert.equal(context.updateTransaction(saved.id, editPatch(context.findById_('receipts', saved.receiptId), { keep: [], add: [] })).ok, true);
  const empty = context.findById_('receipts', saved.receiptId);
  assert.equal(context.updateTransaction(saved.id, editPatch(empty, { keep: [], add: [{ base64: JPEG3, mimeType: 'image/jpeg' }] })).ok, true);
  const added = allFiles(drive.root).find((file) => file.base64 === JPEG3)!;
  assert.equal(context.findById_('receipts', saved.receiptId)!.receiptFileId, added.id);
  assert.equal(activeLines(context, saved.receiptId), 2);
});

test('a failed image edit trashes the newly added image and keeps the saved receipt as it was', () => {
  const { context, drive } = subject();
  const saved = (context.createTransaction(detailedMulti) as ApiSuccess<SavedTransaction>).data;
  const current = context.findById_('receipts', saved.receiptId);
  const update = context.updateRow_;
  context.updateRow_ = ((name: SheetName, id: string, fields: Record<string, unknown>) => { if (name === 'receipts') throw new Error('sheet failure'); return update(name, id, fields); }) as typeof context.updateRow_;
  assert.equal(context.updateTransaction(saved.id, editPatch(current, { keep: current!.receiptFileId.split(','), add: [{ base64: JPEG3, mimeType: 'image/jpeg' }] })).ok, false);
  assert.equal(allFiles(drive.root).find((file) => file.base64 === JPEG3)!.trashed, true);
  context.updateRow_ = update;
  assert.equal(context.findById_('receipts', saved.receiptId)!.receiptFileId, current!.receiptFileId);
});

test('an older one-image record keeps its single id and url and can gain a second image', () => {
  const { context, drive } = subject();
  const saved = (context.createTransaction({ ...detailedMulti, images: undefined, image: { base64: JPEG, mimeType: 'image/jpeg' } }) as ApiSuccess<SavedTransaction>).data;
  const current = context.findById_('receipts', saved.receiptId);
  assert.ok(!current!.receiptFileId.includes(','));
  assert.equal(context.updateTransaction(saved.id, editPatch(current, { keep: [current!.receiptFileId], add: [{ base64: JPEG2, mimeType: 'image/jpeg' }] })).ok, true);
  assert.equal(context.findById_('receipts', saved.receiptId)!.receiptFileId, allFiles(drive.root).map((file) => file.id).join(','));
});
