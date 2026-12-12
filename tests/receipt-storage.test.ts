import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { loadAppsScript } from './helpers/apps-script-env.ts';
import { addWorkshop } from './helpers/workshop.ts';
import { FakeSpreadsheet, createSpreadsheetApp } from './helpers/fake-spreadsheet.ts';
const src = (name: string) => path.resolve(import.meta.dirname, '..', 'dist', name);
interface FakeDrive { sequence: number; byId: Record<string, Folder> }
// Fields are declared only (declare emits no class field), so the fakes are built exactly as before.
class Iterator<T> { declare items: T[]; constructor(items: T[]) { this.items = items; } hasNext() { return this.items.length > 0; } next() { return this.items.shift(); } }
class File { declare id: string; declare name: string; declare trashed: boolean; constructor(id: string, name: string) { this.id = id; this.name = name; this.trashed = false; } getId() { return this.id; } getUrl() { return `https://drive.test/${this.id}`; } setTrashed(value: boolean) { this.trashed = value; } }
class Folder {
  declare id: string; declare name: string; declare drive: FakeDrive; declare folders: Folder[]; declare files: File[];
  constructor(id: string, name: string, drive: FakeDrive) { this.id = id; this.name = name; this.drive = drive; this.folders = []; this.files = []; }
  getFoldersByName(name: string) { return new Iterator(this.folders.filter((folder) => folder.name === name)); }
  createFolder(name: string) { const folder = new Folder(`folder-${++this.drive.sequence}`, name, this.drive); this.folders.push(folder); this.drive.byId[folder.id] = folder; return folder; }
  createFile(blob: { name: string }) { const file = new File(`file-${++this.drive.sequence}`, blob.name); this.files.push(file); return file; }
}

/** The DriveApp mock; a test may add the storage quota calls. */
interface FakeDriveApp { getFolderById(id: string): Folder; getStorageLimit?: () => number; getStorageUsed?: () => number }
interface ConsoleMock { log?(...args: unknown[]): unknown; warn?(...args: unknown[]): unknown; error?(...args: unknown[]): unknown }

function subject(consoleOverride?: ConsoleMock) {
  const spreadsheet = new FakeSpreadsheet(); const drive: FakeDrive = { sequence: 0, byId: {} }; const root = new Folder('root', 'receipts', drive); drive.byId.root = root; let uuid = 0;
  spreadsheet.getId = () => 'receipt-test-sheet';
  const Sheets = { Spreadsheets: { Values: { batchGet(_id: string, options: { ranges: string[] }) { return { valueRanges: options.ranges.map((range) => ({ range, values: spreadsheet.getSheetByName(range.match(/'([^']+)'/)![1])!.values })) }; } } } };
  const context = loadAppsScript(['Config.js', 'SheetRepo.js', 'ApiResponse.js', 'AuthService.js', 'MasterService.js', 'SavingsService.js', 'GeneralSettings.js', 'AiProviders.js', 'AiProviderAnthropic.js', 'AiProviderGemini.js', 'AiProviderOpenAiCompat.js', 'DateService.js', 'ReceiptCalculation.js', 'TransactionService.js', 'DashboardService.js', 'ReceiptService.js'].map(src), {
    SpreadsheetApp: createSpreadsheetApp(spreadsheet), Session: { getActiveUser: () => ({ getEmail: (): string => 'owner@example.com' }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) }, DriveApp: { getFolderById: (id: string) => drive.byId[id] } as FakeDriveApp,
    Utilities: { getUuid: () => `uuid-${++uuid}`, formatDate: (_date: Date, _tz: string, format: string): string => format === 'yyyy-MM-dd' ? '2026-09-10' : '2026-09-10T12:00:00+07:00', newBlob: (bytes: unknown, mime: string, name: string) => ({ bytes, mime, name }), base64Decode: (value: string) => value }, Date, Sheets,
    console: consoleOverride || console
  });
  context.initializeSheets_(); addWorkshop(context); context.updateRow_('settings', 'drive_root_folder_id', { value: 'root' });
  return { context, root };
}
type Context = ReturnType<typeof subject>['context'];

/** A receipt payload whose summary and lines the test reads back. */
type ReceiptPayload = TransactionPayload & { receiptSummary: ReceiptSummary; items: ReceiptLineItem[] };

const photo: TransactionPayload = { requestId: '123e4567-e89b-42d3-a456-426614174000', businessId: 'household', type: 'expense', date: '2026-09-10', amount: 125, categoryId: 'hh_food', vendor: 'ร้าน', paymentMethod: 'cash', inputMethod: 'photo', image: { base64: 'image-data', mimeType: 'image/jpeg' }, aiConfidence: 0.8, aiModel: 'test-model' };
// Its line has no businessId, which ReceiptLineItem requires: the server takes the payload's (TransactionService.ts).
const detailedPhoto = {
  ...photo,
  amount: 107,
  receiptSummary: { paymentTotalSatang: 10700, receiptDiscountSatang: 0, receiptTaxSatang: 700, receiptTaxMode: 'exclusive', roundingSatang: 0 },
  items: [{ lineNo: 1, name: 'สินค้า', quantity: 2, unitPriceSatang: 5000, baseAmountSatang: 10000, discountSatang: 0, taxSatang: 0, taxMode: 'none', categoryId: 'hh_food', finalAmountSatang: 10000, source: 'ai' }]
} as ReceiptPayload;

test('owner editing a member receipt preserves original ownership including new business children', () => {
  const { context } = subject();
  context.appendRow_('users', { email: 'member@example.com', displayName: 'Member', role: 'member', active: true });
  context.Session.getActiveUser = () => ({ getEmail: () => 'member@example.com' });
  const saved = (context.createTransaction(detailedPhoto) as ApiSuccess<SavedTransaction>).data;
  const parent = context.findById_('receipts', saved.receiptId);
  context.Session.getActiveUser = () => ({ getEmail: () => 'owner@example.com' });
  const updated = context.updateTransaction(saved.id, {
    expectedUpdatedAt: parent!.updatedAt, amount: 107, receiptSummary: detailedPhoto.receiptSummary,
    items: [{ ...detailedPhoto.items[0], businessId: 'workshop', categoryId: 'ws_materials' }]
  });
  assert.equal(updated.ok, true);
  assert.equal(context.findById_('receipts', saved.receiptId)!.createdBy, 'member@example.com');
  const child = context.readAll_('transactions').find(row => row.status === 'active');
  assert.equal(child!.createdBy, 'member@example.com');
  assert.equal(child!.createdAt, parent!.createdAt);
  context.Session.getActiveUser = () => ({ getEmail: () => 'member@example.com' });
  assert.equal(context.getTransactionDetail(child!.id).ok, true);
});

for (const state of ['pending', 'deleted', 'missing']) {
  test(`direct receipt access rejects a ${state} parent`, () => {
    const { context } = subject();
    const saved = (context.createTransaction(detailedPhoto) as ApiSuccess<SavedTransaction>).data;
    const child = context.findById_('transactions', saved.id);
    if (state === 'pending') context.updateRow_('receipts', saved.receiptId, { commitState: 'pending' });
    if (state === 'deleted') context.updateRow_('receipts', saved.receiptId, { status: 'deleted' });
    if (state === 'missing') context.updateRow_('transactions', saved.id, { receiptId: 'missing' });
    assert.equal((context.getTransactionDetail(saved.id) as ApiFailure).error?.code, 'NOT_FOUND');
    assert.equal((context.updateTransaction(saved.id, { note: 'edit', expectedUpdatedAt: child!.updatedAt }) as ApiFailure).error?.code, 'NOT_FOUND');
    assert.equal((context.deleteTransaction(saved.id, child!.updatedAt) as ApiFailure).error?.code, 'NOT_FOUND');
  });
}

test('negative taxes and unsafe item amounts are rejected before any writes', () => {
  for (const patch of [
    { receiptSummary: { ...detailedPhoto.receiptSummary, receiptTaxSatang: -700 } },
    ...[{ taxSatang: -1 }, { quantity: -1 }, { unitPriceSatang: -1 }, { discountSatang: 0.5 }].map(item => ({ items: [{ ...detailedPhoto.items[0], ...item }] }))
  ]) {
    const { context, root } = subject();
    assert.equal((context.createTransaction({ ...detailedPhoto, ...patch, confirmMismatch: true }) as ApiFailure).error?.code, 'VALIDATION_ERROR');
    assert.equal(context.readAll_('receipts').length, 0);
    assert.equal(root.folders.length, 0);
  }
});

test('unreadable non-divisible unit price remains optional when final amount is known', () => {
  const { context } = subject();
  const payload = { ...detailedPhoto, items: [{ ...detailedPhoto.items[0], quantity: 3, unitPriceSatang: null, baseAmountSatang: null }] };
  assert.equal(context.createTransaction(payload).ok, true);
  const item = context.readAll_('receipt_items')[0];
  assert.equal(item.unitPriceSatang, '');
  assert.equal(item.baseAmountSatang, '');
  assert.equal(item.finalAmountSatang, 10000);
});

test('invalid item tax mode cannot hide behind a known final amount', () => {
  const { context } = subject();
  assert.equal((context.createTransaction({ ...detailedPhoto, items: [{ ...detailedPhoto.items[0], taxMode: 'invalid' }] }) as ApiFailure).error?.code, 'VALIDATION_ERROR');
});

test('mixed receipt cannot create a child in an archived business', () => {
  const { context } = subject();
  assert.equal(context.archiveBusiness({ id: 'workshop' }).ok, true);
  const result = context.createTransaction({ ...detailedPhoto, items: [{ ...detailedPhoto.items[0], businessId: 'workshop', categoryId: 'ws_materials' }] });
  assert.equal((result as ApiFailure).error?.code, 'VALIDATION_ERROR');
  assert.equal(context.readAll_('transactions').length, 0);
});

test('another member cannot resume an existing receipt request', () => {
  const { context } = subject();
  const saved = (context.createTransaction(detailedPhoto) as ApiSuccess<SavedTransaction>).data;
  context.updateRow_('receipts', saved.receiptId, { commitState: 'pending' });
  context.appendRow_('users', { email: 'member@example.com', role: 'member', active: true });
  context.Session.getActiveUser = () => ({ getEmail: () => 'member@example.com' });
  assert.equal((context.createTransaction(detailedPhoto) as ApiFailure).error?.code, 'UNAUTHORIZED');
});

test('failed shared edit resumes only with its complete payload and original version', () => {
  const { context } = subject();
  const saved = (context.createTransaction(detailedPhoto) as ApiSuccess<SavedTransaction>).data;
  const originalVersion = context.findById_('receipts', saved.receiptId)!.updatedAt;
  context.Utilities.formatDate = (_date, _tz, format) => format === 'yyyy-MM-dd' ? '2026-09-10' : '2026-09-10T12:01:00+07:00';
  const patch: TransactionPatch = { businessId: 'workshop', type: 'expense', date: photo.date, amount: 107, categoryId: 'ws_materials', vendor: 'edited', note: '', paymentMethod: 'cash', expectedUpdatedAt: originalVersion, receiptSummary: detailedPhoto.receiptSummary, items: [{ ...detailedPhoto.items[0], businessId: 'workshop', categoryId: 'ws_materials' }] };
  // The line rows are written together (appendRows_), so the edit is interrupted there.
  const append = context.appendRows_;
  context.appendRows_ = (sheet, rows) => { if (sheet === 'receipt_items') throw new Error('interrupted edit'); return append(sheet, rows); };
  assert.equal(context.updateTransaction(saved.id, patch).ok, false);
  assert.equal(context.findById_('receipts', saved.receiptId)!.updatedAt, originalVersion);
  assert.equal((context.getTransactionDetail(saved.id) as ApiFailure).error?.code, 'NOT_FOUND');
  assert.equal((context.updateTransaction(saved.id, { note: 'partial', expectedUpdatedAt: originalVersion }) as ApiFailure).error?.code, 'NOT_FOUND');
  context.appendRows_ = append;
  const resumed = context.updateTransaction(saved.id, patch);
  assert.equal(resumed.ok, true);
  assert.equal(context.readAll_('transactions').filter(row => row.status === 'active').length, 1);
  assert.equal(context.readAll_('receipt_items').filter(row => row.status === 'active').length, 1);
  assert.equal(context.findById_('receipts', saved.receiptId)!.commitState, 'committed');
});

test('interrupted shared deletion hides the entire receipt and can finish cleanup on retry', () => {
  for (const failingSheet of ['transactions', 'receipt_items']) {
    const { context } = subject();
    const payload = { ...detailedPhoto, amount: 150, receiptSummary: { paymentTotalSatang: 15000, receiptDiscountSatang: 0, receiptTaxSatang: 0, receiptTaxMode: 'none', roundingSatang: 0 }, items: [
      { ...detailedPhoto.items[0], businessId: 'household' },
      { ...detailedPhoto.items[0], name: 'feed', businessId: 'workshop', categoryId: 'ws_materials', finalAmountSatang: 5000 }
    ] };
    const saved = (context.createTransaction(payload) as ApiSuccess<SavedTransaction>).data;
    const version = context.findById_('receipts', saved.receiptId)!.updatedAt;
    const update = context.updateRow_;
    let count = 0;
    context.updateRow_ = (sheet, id, patch) => { if (sheet === failingSheet && (patch as { status?: RowStatus | null }).status === 'deleted' && ++count === 2) throw new Error('interrupted deletion'); return update(sheet, id, patch); };
    assert.equal(context.deleteTransaction(saved.id, version).ok, false);
    assert.equal((context.listTransactions({ businessId: 'ALL', from: '2026-09-01', to: '2026-09-30' }) as ApiSuccess<TransactionList>).data.total, 0);
    assert.equal((context.getTransactionDetail(saved.id) as ApiFailure).error?.code, 'NOT_FOUND');
    context.updateRow_ = update;
    assert.equal(context.deleteTransaction(saved.id, version).ok, true);
    assert.ok(context.readAll_('transactions').every(row => row.status === 'deleted'));
    assert.ok(context.readAll_('receipt_items').every(row => row.status === 'deleted'));
  }
});

test('photo transaction stores one file in business/month and is idempotent', () => {
  const { context, root } = subject(); const first = context.createTransaction(photo); const second = context.createTransaction(photo);
  assert.equal(first.ok, true); assert.deepEqual(JSON.parse(JSON.stringify(second)), JSON.parse(JSON.stringify(first)));
  const business = root.folders[0]; const month = business.folders[0]; assert.equal(business.name, 'household'); assert.equal(month.name, '2026-09'); assert.equal(month.files.length, 1); assert.equal(month.files[0].name, `2026-09-10_${first.data.id}.jpg`);
  const row = context.readAll_('transactions')[0]; assert.equal(row.receiptFileId, month.files[0].id); assert.equal(row.receiptUrl, month.files[0].getUrl()); assert.equal(row.aiConfidence, 0.8);
});

test('sheet failure trashes the just-created file', () => {
  const { context, root } = subject(); context.appendRow_ = () => { throw new Error('sheet failed'); }; const result = context.createTransaction(photo);
  assert.equal(result.ok, false); assert.equal(root.folders[0].folders[0].files[0].trashed, true);
});

test('manual transaction creates no Drive file', () => {
  const { context, root } = subject(); const payload: TransactionPayload = { ...photo, inputMethod: 'manual' }; delete payload.image; delete payload.aiConfidence; delete payload.aiModel;
  assert.equal(context.createTransaction(payload).ok, true); assert.equal(root.folders.length, 0);
});

test('detailed photo commits transaction and item allocation together', () => {
  const { context } = subject();
  const result = context.createTransaction(detailedPhoto);
  assert.equal(result.ok, true);
  const transaction = context.readAll_('transactions')[0];
  const items = context.readAll_('receipt_items');
  assert.equal(transaction.commitState, 'committed');
  assert.equal(transaction.hasLineItems, true);
  assert.equal(transaction.paymentTotalSatang, 10700);
  assert.ok(transaction.receiptId);
  assert.equal(context.readAll_('receipts')[0].commitState, 'committed');
  assert.equal(items.length, 1);
  assert.equal(items[0].transactionId, result.data.id);
  assert.equal(items[0].allocatedAmountSatang, 10700);
  assert.equal((context.getTransactionDetail(result.data.id) as ApiSuccess<TransactionDetail>).data.items.length, 1);
});

test('mixed receipt creates one parent, one image and one committed child per business', () => {
  const { context, root } = subject();
  const payload = {
    ...detailedPhoto,
    amount: 150,
    receiptSummary: { paymentTotalSatang: 15000, receiptDiscountSatang: 0, receiptTaxSatang: 0, receiptTaxMode: 'none', roundingSatang: 0 },
    items: [
      { ...detailedPhoto.items[0], businessId: 'household', categoryId: 'hh_household', finalAmountSatang: 10000 },
      { ...detailedPhoto.items[0], lineNo: 2, name: 'raw materials', quantity: 1, unitPriceSatang: 5000, baseAmountSatang: 5000, businessId: 'workshop', categoryId: 'ws_materials', finalAmountSatang: 5000 }
    ]
  };
  const saved = context.createTransaction(payload);
  assert.equal(saved.ok, true);
  assert.equal(context.readAll_('receipts').length, 1);
  assert.equal(context.readAll_('transactions').length, 2);
  assert.deepEqual(context.readAll_('transactions').map((row) => [row.businessId, row.amount, row.commitState]), [['household', 100, 'committed'], ['workshop', 50, 'committed']]);
  assert.deepEqual(context.readAll_('receipt_items').map((row) => [row.businessId, row.transactionId, row.allocatedAmountSatang]), [['household', saved.data.transactionIds![0], 10000], ['workshop', saved.data.transactionIds![1], 5000]]);
  assert.equal(root.folders[0].folders[0].files.length, 1);
});

test('mixed receipt retry reuses parent, children, items and image', () => {
  const { context, root } = subject();
  const payload = { ...detailedPhoto, items: [{ ...detailedPhoto.items[0], businessId: 'household' }] };
  const first = context.createTransaction(payload);
  const second = context.createTransaction(payload);
  assert.deepEqual(JSON.parse(JSON.stringify(second)), JSON.parse(JSON.stringify(first)));
  assert.equal(context.readAll_('receipts').length, 1);
  assert.equal(context.readAll_('transactions').length, 1);
  assert.equal(context.readAll_('receipt_items').filter((row) => row.status === 'active').length, 1);
  assert.equal(root.folders[0].folders[0].files.length, 1);
});

test('partial child commit stays invisible until retry commits the parent', () => {
  const { context } = subject();
  const payload = {
    ...detailedPhoto, amount: 150,
    receiptSummary: { paymentTotalSatang: 15000, receiptDiscountSatang: 0, receiptTaxSatang: 0, receiptTaxMode: 'none', roundingSatang: 0 },
    items: [
      { ...detailedPhoto.items[0], businessId: 'household', categoryId: 'hh_food', finalAmountSatang: 10000 },
      { ...detailedPhoto.items[0], lineNo: 2, name: 'feed', businessId: 'workshop', categoryId: 'ws_materials', unitPriceSatang: 5000, baseAmountSatang: 5000, finalAmountSatang: 5000 }
    ]
  };
  const originalUpdate = context.updateRow_;
  let committedChildren = 0;
  context.updateRow_ = (sheet, id, values) => {
    if (sheet === 'transactions' && (values as { commitState?: CommitState | '' | null }).commitState === 'committed' && ++committedChildren === 2) throw new Error('second child failed');
    return originalUpdate(sheet, id, values);
  };
  assert.equal(context.createTransaction(payload).ok, false);
  assert.equal((context.listTransactions({ businessId: 'ALL', from: '2026-09-01', to: '2026-09-30' }) as ApiSuccess<TransactionList>).data.total, 0);
  context.updateRow_ = originalUpdate;
  assert.equal(context.createTransaction(payload).ok, true);
  assert.equal((context.listTransactions({ businessId: 'ALL', from: '2026-09-01', to: '2026-09-30' }) as ApiSuccess<TransactionList>).data.total, 2);
});

test('mixed receipt allocates receipt discount, exclusive tax and rounding across businesses', () => {
  const { context } = subject();
  const payload = {
    ...detailedPhoto, amount: 150.99,
    receiptSummary: { paymentTotalSatang: 15099, receiptDiscountSatang: 100, receiptTaxSatang: 200, receiptTaxMode: 'exclusive', roundingSatang: -1 },
    items: [
      { ...detailedPhoto.items[0], businessId: 'household', categoryId: 'hh_food', finalAmountSatang: 10000 },
      { ...detailedPhoto.items[0], lineNo: 2, name: 'feed', businessId: 'workshop', categoryId: 'ws_materials', unitPriceSatang: 5000, baseAmountSatang: 5000, finalAmountSatang: 5000 }
    ]
  };
  assert.equal(context.createTransaction(payload).ok, true);
  const children = context.readAll_('transactions');
  const items = context.readAll_('receipt_items').filter((row) => row.status === 'active');
  assert.equal(Math.round(children.reduce((sum, row) => sum + row.amount, 0) * 100), 15099);
  assert.equal(items.reduce((sum, row) => sum + row.allocatedAmountSatang, 0), 15099);
  assert.deepEqual(items.map((row) => row.allocatedAmountSatang), [10066, 5033]);
});

/** orderFixture's payload: the client's shippingAllocation also carries a version. */
type OrderPayload = ReceiptPayload & { shippingAllocation: { version: number; categoryByBusiness: Record<string, string>; zeroBasisBusinessId: string } };
function orderFixture(context: Context): OrderPayload {
  context.appendRow_('categories', { id: 'hh_shipping', businessId: 'household', type: 'expense', nameTh: 'ค่าจัดส่ง', active: true });
  return { ...detailedPhoto, amount: 281,
    receiptSummary: { paymentTotalSatang: 28100, orderDiscountSatang: 7800, shippingFeeSatang: 7700,
      shippingDiscountSatang: 3800, couponScope: 'all_products', paymentStatus: 'confirmed',
      receiptTaxSatang: 0, receiptTaxMode: 'none', receiptTaxScope: 'products_only', roundingSatang: 0 },
    shippingAllocation: { version: 1, categoryByBusiness: { household: 'hh_shipping' }, zeroBasisBusinessId: '' },
    items: [{ ...detailedPhoto.items[0], quantity: 4, unitPriceSatang: 8000, baseAmountSatang: 32000,
      finalAmountSatang: 32000, orderDiscountEligible: true, shippingEligible: true }]
  };
}

for (const invalid of ['negative tax', 'invalid tax mode', 'payment mismatch', 'archived shipping ledger']) {
  test('order rejects ' + invalid + ' before creating data or an image', () => {
    const { context, root } = subject(); const payload = orderFixture(context);
    if (invalid === 'negative tax') {
      payload.receiptSummary.receiptTaxMode = 'exclusive'; payload.receiptSummary.receiptTaxSatang = -25000;
      payload.receiptSummary.paymentTotalSatang = 3100; payload.amount = 31;
    }
    if (invalid === 'invalid tax mode') payload.receiptSummary.receiptTaxMode = 'garbage';
    if (invalid === 'payment mismatch') payload.amount = 500;
    if (invalid === 'archived shipping ledger') {
      context.updateRow_('businesses', 'workshop', { active: false });
      payload.receiptSummary.orderDiscountSatang = 32000; payload.receiptSummary.paymentTotalSatang = 3900; payload.amount = 39;
      payload.shippingAllocation = { version: 1, categoryByBusiness: { workshop: 'ws_materials' }, zeroBasisBusinessId: 'workshop' };
    }
    const result = context.createTransaction(payload);
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'VALIDATION_ERROR');
    assert.equal(context.readAll_('receipts').length, 0);
    assert.equal(context.readAll_('transactions').length, 0);
    assert.equal(root.folders.length, 0);
  });
}

for (const mismatch of [false, true]) {
  test('browser round trip preserves legacy allocation, mismatch=' + mismatch, () => {
    const { context } = subject();
    const payload = { ...detailedPhoto, amount: mismatch ? 91 : 90, confirmMismatch: mismatch,
      receiptSummary: { paymentTotalSatang: mismatch ? 9100 : 9000, receiptDiscountSatang: 1000,
        receiptTaxSatang: 0, receiptTaxMode: 'none', roundingSatang: 0 } };
    const saved = context.createTransaction(payload); assert.equal(saved.ok, true);
    const before = (context.getTransactionDetail(saved.data.id) as ApiSuccess<TransactionDetail>).data;
    const browser = vm.createContext({});
    vm.runInContext(fs.readFileSync(path.resolve(import.meta.dirname, '..', 'dist', 'ui', 'receipt.html'), 'utf8').replace(/<\/?script>/g, ''), browser);
    const state = browser.receiptStateFromSavedDetail(before, 'household');
    const patch = browser.attachReceiptDetails({ amount: payload.amount, note: 'Edited note', expectedUpdatedAt: before.receipt!.updatedAt }, state);
    const result = context.updateTransaction(saved.data.id, JSON.parse(JSON.stringify(patch)));
    assert.equal(result.ok, true, JSON.stringify((result as ApiFailure).error));
    const after = (context.getTransactionDetail(saved.data.id) as ApiSuccess<TransactionDetail>).data;
    assert.deepEqual(after.items.map(row => [row.categoryId, row.allocatedAmountSatang]), before.items.map(row => [row.categoryId, row.allocatedAmountSatang]));
    assert.equal(after.receipt!.paymentTotalSatang, before.receipt!.paymentTotalSatang);
  });
}

test('online order persists raw shipping choices and aggregates product and net shipping once', () => {
  const { context } = subject();
  context.appendRow_('categories', { id: 'hh_shipping', businessId: 'household', type: 'expense',
    nameTh: 'ค่าจัดส่ง', nameEn: 'Shipping', keywords: 'delivery', sortOrder: 9, active: true });
  const payload = { ...detailedPhoto, amount: 281,
    receiptSummary: { paymentTotalSatang: 28100, orderDiscountSatang: 7800,
      shippingFeeSatang: 7700, shippingDiscountSatang: 3800, couponScope: 'all_products',
      paymentStatus: 'confirmed', receiptTaxSatang: 0, receiptTaxMode: 'none', receiptTaxScope: 'products_only',
      roundingSatang: 0 },
    shippingAllocation: { version: 1, categoryByBusiness: { household: 'hh_shipping' }, zeroBasisBusinessId: '' },
    items: [{ ...detailedPhoto.items[0], quantity: 4, unitPriceSatang: 8000, baseAmountSatang: 32000,
      finalAmountSatang: 32000, orderDiscountEligible: true, shippingEligible: true }]
  };
  const saved = context.createTransaction(payload);
  assert.equal(saved.ok, true);
  const receipt = context.findById_('receipts', saved.data.receiptId);
  assert.equal(receipt!.receiptDiscountSatang, 7800);
  assert.equal(receipt!.shippingFeeSatang, 7700);
  assert.equal(receipt!.shippingDiscountSatang, 3800);
  assert.deepEqual(JSON.parse(receipt!.shippingAllocationJson), payload.shippingAllocation);
  const rows = context.readAll_('receipt_items').filter((row) => row.status === 'active');
  assert.deepEqual(rows.map((row) => [row.lineKind, row.categoryId, row.allocatedAmountSatang]), [
    ['product', 'hh_food', 24200], ['shipping', 'hh_shipping', 3900]
  ]);
  assert.equal(context.readAll_('transactions')[0].amount, 281);
  const current = context.readAll_('transactions')[0];
  const updated = context.updateTransaction(current.id, {
    businessId: payload.businessId, type: payload.type, date: payload.date,
    amount: payload.amount, categoryId: payload.categoryId, vendor: payload.vendor,
    note: '', paymentMethod: payload.paymentMethod, receiptSummary: payload.receiptSummary,
    items: payload.items, shippingAllocation: payload.shippingAllocation,
    expectedUpdatedAt: current.updatedAt
  });
  assert.equal(updated.ok, true, JSON.stringify((updated as ApiFailure).error));
  assert.deepEqual(context.readAll_('receipt_items').filter((row) => row.status === 'active')
    .map((row) => [row.lineKind, row.categoryId, row.allocatedAmountSatang]), [
    ['product', 'hh_food', 24200], ['shipping', 'hh_shipping', 3900]
  ]);
});

test('all-products coupon cannot be changed by inconsistent item flags', () => {
  const { context } = subject(); const payload = orderFixture(context);
  payload.items[0].orderDiscountEligible = false;
  const saved = context.createTransaction(payload);
  assert.equal(saved.ok, true, JSON.stringify((saved as ApiFailure).error));
  const row = context.readAll_('receipt_items').find(item => item.lineKind === 'product');
  assert.equal(row!.orderDiscountEligible, true);
  assert.equal(row!.allocatedAmountSatang, 24200);
});

test('unused shipping choices do not block a free-shipping order', () => {
  const { context } = subject(); const payload = orderFixture(context);
  payload.receiptSummary.shippingDiscountSatang = 7700;
  payload.receiptSummary.paymentTotalSatang = 24200; payload.amount = 242;
  payload.shippingAllocation.categoryByBusiness = { household: 'removed-category' };
  const saved = context.createTransaction(payload);
  assert.equal(saved.ok, true, JSON.stringify((saved as ApiFailure).error));
  const parent = context.findById_('receipts', saved.data.receiptId);
  assert.deepEqual(JSON.parse(parent!.shippingAllocationJson).categoryByBusiness, {});
  assert.equal(context.readAll_('receipt_items').filter(row => row.lineKind === 'shipping').length, 0);
});

test('shipping receipt moves ledgers on edit without a second image or duplicate active rows', () => {
  const { context } = subject(); const payload = orderFixture(context);
  const saved = context.createTransaction(payload); assert.equal(saved.ok, true);
  const before = (context.getTransactionDetail(saved.data.id) as ApiSuccess<TransactionDetail>).data;
  const browser = vm.createContext({});
  vm.runInContext(fs.readFileSync(path.resolve(import.meta.dirname, '..', 'dist', 'ui', 'receipt.html'), 'utf8').replace(/<\/?script>/g, ''), browser);
  const state = browser.receiptStateFromSavedDetail(before, 'household');
  state.items[0].businessId = 'workshop'; state.items[0].categoryId = 'ws_materials';
  state.shippingAllocation.categoryByBusiness.workshop = 'ws_materials';
  const patch = browser.attachReceiptDetails({ amount: 281, expectedUpdatedAt: before.receipt!.updatedAt }, state);
  const result = context.updateTransaction(saved.data.id, JSON.parse(JSON.stringify(patch)));
  assert.equal(result.ok, true, JSON.stringify((result as ApiFailure).error));
  assert.equal(context.findById_('receipts', saved.data.receiptId)!.receiptFileId, before.receipt!.receiptFileId);
  const children = context.readAll_('transactions').filter(row => row.status === 'active');
  assert.deepEqual(children.map(row => [row.businessId, row.amount]), [['workshop', 281]]);
  assert.deepEqual(context.readAll_('receipt_items').filter(row => row.status === 'active').map(row => [row.lineKind, row.allocatedAmountSatang]), [['product', 24200], ['shipping', 3900]]);
});

test('version 36 form payload for selected-product coupon saves through the server contract', () => {
  const { context } = subject();
  context.appendRow_('businesses', { id: 'shop', nameTh: 'ร้านค้า', nameEn: 'Shop sales', active: true, sortOrder: 3, driveFolderId: '' });
  context.appendRow_('categories', { id: 'shop_stock', businessId: 'shop', type: 'expense', nameTh: 'ซื้อสินค้า', nameEn: 'Bulk stock purchases', keywords: 'shop', sortOrder: 1, active: true });
  context.appendRow_('categories', { id: 'shop_shipping', businessId: 'shop', type: 'expense', nameTh: 'ค่าขนส่งและจัดส่ง', nameEn: 'Transport and delivery', keywords: 'delivery', sortOrder: 2, active: true });
  const browser = vm.createContext({ console, Intl, Date, setTimeout, clearTimeout });
  for (const name of ['app.html', 'receipt.html']) vm.runInContext(fs.readFileSync(path.resolve(import.meta.dirname, '..', 'dist', 'ui', name), 'utf8').replace(/<\/?script>/g, ''), browser);
  const state = browser.createReceiptDetailState({ receiptSummary: {
    paymentTotalSatang: 28100, orderDiscountSatang: 7800, receiptDiscountSatang: 7800,
    shippingFeeSatang: 7700, shippingDiscountSatang: 3800, couponScope: 'selected_products',
    paymentStatus: 'confirmed', receiptTaxSatang: 0, receiptTaxMode: 'none', receiptTaxScope: 'products_only', roundingSatang: 0
  }, items: [{ name: 'Shop', quantity: 4, unitPriceSatang: 8000, baseAmountSatang: 32000,
    discountSatang: 0, taxSatang: 0, taxMode: 'none', businessId: 'shop', categoryId: 'shop_stock',
    finalAmountSatang: 32000, orderDiscountEligible: true, shippingEligible: true, source: 'ai' }] }, 'shop');
  state.shippingAllocation.categoryByBusiness.shop = 'shop_shipping';
  const form = { businessId: 'shop', type: 'expense', date: '2026-09-10', amount: '281', categoryId: 'shop_stock', vendor: '', note: '', paymentMethod: '' };
  const payload = browser.attachReceiptPayload(browser.buildManualPayload(form, photo.requestId), {
    base64: photo.image!.base64, mimeType: photo.image!.mimeType, analysis: { confidence: 0.8, model: 'test-model' }, detailState: state
  });

  assert.equal(payload.receiptSummary.orderDiscountSatang, 7800);
  assert.equal(payload.receiptSummary.receiptDiscountSatang, 7800);
  assert.equal(payload.items[0].orderDiscountEligible, true);
  assert.equal(payload.items[0].shippingEligible, true);
  const saved = context.createTransaction(JSON.parse(JSON.stringify(payload)));
  assert.equal(saved.ok, true);
  assert.equal(context.readAll_('transactions').find((row) => row.businessId === 'shop')!.amount, 281);
});

test('Drive folder lookup failure is returned as a safe image-storage stage error before any data row', () => {
  const { context } = subject({ log() {}, warn() {}, error() {} });
  context.updateRow_('businesses', 'household', { driveFolderId: 'unreadable-folder' });
  // Neither the stored business folder nor the receipt root can be opened.
  context.DriveApp.getFolderById = () => { throw new Error('Access denied: DriveApp.'); };

  const result = context.createTransaction(detailedPhoto);

  assert.equal(result.ok, false);
  assert.deepEqual(JSON.parse(JSON.stringify(result.error)), {
    code: 'RECEIPT_STORAGE_ACCESS',
    message: 'ไม่สามารถเข้าถึงโฟลเดอร์เก็บรูปใบเสร็จได้ กรุณาติดต่อเจ้าของ'
  });
  assert.equal(context.readAll_('receipts').length, 0);
  assert.equal(context.readAll_('transactions').length, 0);
  assert.equal(context.readAll_('receipt_items').length, 0);
});

test('192 THB order stores 138 THB product and 54 THB shipping exactly once', () => {
  const { context } = subject();
  const payload = { ...detailedPhoto, businessId: 'workshop', categoryId: 'ws_materials', amount: 192,
    receiptSummary: { paymentTotalSatang: 19200, orderDiscountSatang: 0,
      shippingFeeSatang: 5400, shippingDiscountSatang: 0, couponScope: 'none',
      paymentStatus: 'confirmed', receiptTaxSatang: 0, receiptTaxMode: 'none',
      receiptTaxScope: 'products_only', roundingSatang: 0 },
    shippingAllocation: { version: 1, categoryByBusiness: { workshop: 'ws_packaging' }, zeroBasisBusinessId: '' },
    items: [{ ...detailedPhoto.items[0], name: 'Feed', quantity: 2, unitPriceSatang: 6900,
      baseAmountSatang: 13800, finalAmountSatang: 13800, businessId: 'workshop',
      categoryId: 'ws_materials', orderDiscountEligible: false, shippingEligible: true }]
  };
  const saved = context.createTransaction(payload);
  assert.equal(saved.ok, true, JSON.stringify((saved as ApiFailure).error));
  const rows = context.readAll_('receipt_items').filter((row) => row.status === 'active');
  assert.deepEqual(rows.map((row) => [row.lineKind, row.categoryId, row.allocatedAmountSatang]), [
    ['product', 'ws_materials', 13800], ['shipping', 'ws_packaging', 5400]
  ]);
  assert.equal(Math.round(context.readAll_('transactions')[0].amount * 100), 19200);
});

test('file creation failure records its storage stage without exposing Drive details', () => {
  const logs: unknown[] = [];
  const { context, root } = subject({ error: (message) => logs.push(message) });
  const createBusinessFolder = root.createFolder.bind(root);
  root.createFolder = (name) => {
    const businessFolder = createBusinessFolder(name);
    const createMonthFolder = businessFolder.createFolder.bind(businessFolder);
    businessFolder.createFolder = (month) => {
      const monthFolder = createMonthFolder(month);
      monthFolder.createFile = () => { throw new Error('Drive file write failed'); };
      return monthFolder;
    };
    return businessFolder;
  };

  const result = context.createTransaction(detailedPhoto);

  assert.equal((result as ApiFailure).error?.code, 'RECEIPT_STORAGE_ACCESS');
  assert.deepEqual(logs, ['Receipt image storage issue at file_create: Error: Drive file write failed']);
  assert.equal((result as ApiFailure).error.message, 'ไม่สามารถเข้าถึงโฟลเดอร์เก็บรูปใบเสร็จได้ กรุณาติดต่อเจ้าของ');
  assert.equal(context.readAll_('receipts').length, 0);
});

test('an existing business folder allows image save without access to the receipt root', () => {
  const { context, root } = subject();
  const businessFolder = root.createFolder('household');
  context.updateRow_('businesses', 'household', { driveFolderId: businessFolder.id });
  const getFolderById = context.DriveApp.getFolderById;
  context.DriveApp.getFolderById = (id) => {
    if (id === 'root') throw new Error('Root folder is not shared with this member');
    return getFolderById(id);
  };

  const result = context.createTransaction(detailedPhoto);

  assert.equal(result.ok, true);
  assert.equal(context.readAll_('receipts').length, 1);
  assert.equal(businessFolder.folders.length, 1);
  assert.equal(businessFolder.folders[0].files.length, 1);
});

test('online order fails safely before Drive when shipping schema migration is missing', () => {
  const { context, root } = subject();
  for (const [sheetName, legacyColumnCount] of [['receipts', 21], ['receipt_items', 20]] as [SheetName, number][]) {
    const sheet = context.SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);
    sheet!.values = sheet!.values.map((row) => row.slice(0, legacyColumnCount));
  }
  context.appendRow_('categories', { id: 'hh_shipping', businessId: 'household', type: 'expense',
    nameTh: 'ค่าจัดส่ง', nameEn: 'Shipping', keywords: 'delivery', sortOrder: 9, active: true });
  const payload = { ...detailedPhoto, amount: 281,
    receiptSummary: { paymentTotalSatang: 28100, orderDiscountSatang: 7800,
      shippingFeeSatang: 7700, shippingDiscountSatang: 3800, couponScope: 'all_products',
      paymentStatus: 'confirmed', receiptTaxSatang: 0, receiptTaxMode: 'none', receiptTaxScope: 'products_only',
      roundingSatang: 0 },
    shippingAllocation: { version: 1, categoryByBusiness: { household: 'hh_shipping' }, zeroBasisBusinessId: '' },
    items: [{ ...detailedPhoto.items[0], quantity: 4, unitPriceSatang: 8000, baseAmountSatang: 32000,
      finalAmountSatang: 32000, orderDiscountEligible: true, shippingEligible: true }]
  };

  const rejected = context.createTransaction(payload);
  assert.equal((rejected as ApiFailure).error?.code, 'SCHEMA_UPDATE_REQUIRED');
  assert.equal(context.readAll_('receipts').length, 0);
  assert.equal(context.readAll_('transactions').length, 0);
  assert.equal(context.readAll_('receipt_items').length, 0);
  assert.equal(root.folders.length, 0);

  context.ensureSchema_();
  const saved = context.createTransaction(payload);
  assert.equal(saved.ok, true);
  assert.equal(context.readAll_('transactions')[0].amount, 281);
});

test('new order contract blocks unknown payment and invalid shipping category before writing', () => {
  for (const patch of [
    { receiptSummary: { paymentStatus: 'unknown' } },
    { shippingAllocation: { version: 1, categoryByBusiness: { household: 'ws_materials' }, zeroBasisBusinessId: '' } }
  ]) {
    const { context } = subject();
    const base = { ...detailedPhoto, receiptSummary: { ...detailedPhoto.receiptSummary,
      orderDiscountSatang: 0, shippingFeeSatang: 100, shippingDiscountSatang: 0, couponScope: 'none',
      paymentStatus: 'confirmed', receiptTaxScope: 'products_only', paymentTotalSatang: 10100 }, amount: 101,
      shippingAllocation: { version: 1, categoryByBusiness: { household: 'hh_food' }, zeroBasisBusinessId: '' },
      items: [{ ...detailedPhoto.items[0], orderDiscountEligible: true, shippingEligible: true }] };
    const payload = { ...base, ...patch, receiptSummary: { ...base.receiptSummary, ...(patch.receiptSummary || {}) } };
    assert.equal((context.createTransaction(payload) as ApiFailure).error?.code, 'VALIDATION_ERROR');
    assert.equal(context.readAll_('receipts').length, 0);
  }
});

test('one child opens the shared receipt and editing can move all items to another business', () => {
  const { context } = subject();
  const saved = context.createTransaction({ ...detailedPhoto, items: [{ ...detailedPhoto.items[0], businessId: 'household' }] });
  const detail = context.getTransactionDetail((saved as ApiSuccess<SavedTransaction>).data.id);
  assert.equal(detail.ok, true);
  assert.equal(detail.data.receipt!.id, (saved as ApiSuccess<SavedTransaction>).data.receiptId);
  assert.equal(detail.data.transactions.length, 1);
  const movedItems = detail.data.items.map((item) => ({ ...item, businessId: 'workshop', categoryId: 'ws_materials' }));
  const updated = context.updateTransaction((saved as ApiSuccess<SavedTransaction>).data.id, {
    amount: 107, businessId: 'workshop', categoryId: 'ws_materials', expectedUpdatedAt: detail.data.receipt!.updatedAt,
    receiptSummary: { paymentTotalSatang: 10700, receiptDiscountSatang: 0, receiptTaxSatang: 700, receiptTaxMode: 'exclusive', roundingSatang: 0 },
    // The saved lines go back as the client sends them after loading the receipt.
    items: movedItems as ReceiptLineItem[]
  });
  assert.equal(updated.ok, true);
  const activeChildren = context.readAll_('transactions').filter((row) => row.status === 'active');
  assert.equal(activeChildren.length, 1);
  assert.equal(activeChildren[0].businessId, 'workshop');
  assert.equal(context.readAll_('receipt_items').filter((row) => row.status === 'active')[0].businessId, 'workshop');
});

test('deleting either child logically deletes the shared receipt, every child and item', () => {
  const { context } = subject();
  const payload = { ...detailedPhoto, amount: 150, receiptSummary: { paymentTotalSatang: 15000, receiptDiscountSatang: 0, receiptTaxSatang: 0, receiptTaxMode: 'none', roundingSatang: 0 }, items: [
    { ...detailedPhoto.items[0], businessId: 'household', finalAmountSatang: 10000 },
    { ...detailedPhoto.items[0], lineNo: 2, businessId: 'workshop', categoryId: 'ws_materials', finalAmountSatang: 5000 }
  ] };
  const saved = context.createTransaction(payload);
  const receipt = context.findById_('receipts', (saved as ApiSuccess<SavedTransaction>).data.receiptId);
  assert.equal(context.deleteTransaction((saved as ApiSuccess<SavedTransaction>).data.transactionIds![1], receipt!.updatedAt).ok, true);
  assert.ok(context.readAll_('transactions').every((row) => row.status === 'deleted'));
  assert.ok(context.readAll_('receipt_items').every((row) => row.status === 'deleted'));
  assert.equal(context.findById_('receipts', (saved as ApiSuccess<SavedTransaction>).data.receiptId)!.status, 'deleted');
});

test('mixed receipt totals agree for each business, ALL, categories and profit loss', () => {
  const { context } = subject();
  const payload = { ...detailedPhoto, amount: 150, receiptSummary: { paymentTotalSatang: 15000, receiptDiscountSatang: 0, receiptTaxSatang: 0, receiptTaxMode: 'none', roundingSatang: 0 }, items: [
    { ...detailedPhoto.items[0], businessId: 'household', finalAmountSatang: 10000 },
    { ...detailedPhoto.items[0], lineNo: 2, businessId: 'workshop', categoryId: 'ws_materials', unitPriceSatang: 5000, baseAmountSatang: 5000, finalAmountSatang: 5000 }
  ] };
  assert.equal(context.createTransaction(payload).ok, true);
  const dashboard = (businessId: string) => (context.getDashboard({ businessId, range: 'month', anchorDate: '2026-09-10' }) as ApiSuccess<Dashboard>).data;
  assert.equal(dashboard('household').summary.expense, 100);
  assert.equal(dashboard('workshop').summary.expense, 50);
  const all = dashboard('ALL');
  assert.equal(all.summary.expense, 150);
  assert.equal(all.byCategory.reduce((sum, row) => sum + row.amount, 0), 150);
  const profit = (context.getProfitLoss({ businessId: 'ALL', month: '2026-09' }) as ApiSuccess<ProfitLoss>).data;
  assert.equal(profit.totals.expense.reduce((sum, amount) => sum + amount, 0), 150);
  assert.equal(profit.expense.flatMap((row) => row.amounts).reduce((sum, amount) => sum + amount, 0), 150);
});

test('failed item save stays pending and same request resumes without duplicate image or transaction', () => {
  const { context, root } = subject();
  const originalAppend = context.appendRows_;
  let failOnce = true;
  context.appendRows_ = (sheet, rows) => {
    if (sheet === 'receipt_items' && failOnce) { failOnce = false; throw new Error('item failed'); }
    return originalAppend(sheet, rows);
  };

  const failed = context.createTransaction(detailedPhoto);
  assert.equal(failed.ok, false);
  assert.equal((context.listTransactions({ businessId: 'household', from: '2026-09-01', to: '2026-09-30' }) as ApiSuccess<TransactionList>).data.total, 0);
  const retried = context.createTransaction(detailedPhoto);

  assert.equal(retried.ok, true);
  assert.equal(context.readAll_('transactions').length, 1);
  assert.equal(context.readAll_('receipt_items').filter((item) => item.status === 'active').length, 1);
  assert.equal(root.folders[0].folders[0].files.length, 1);
});

test('different request ids allow legitimate transactions with the same date vendor and amount', () => {
  const { context } = subject();
  const first = context.createTransaction(photo);
  const second = context.createTransaction({ ...photo, requestId: '223e4567-e89b-42d3-a456-426614174000' });
  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  assert.notEqual(first.data.id, second.data.id);
  assert.equal(context.readAll_('transactions').length, 2);
});

for (const detailed of [false, true]) {
  test(`deleted ${detailed ? 'detailed receipt' : 'photo transaction'} cannot be recreated by retrying its requestId`, () => {
    const { context, root } = subject();
    const payload = detailed ? detailedPhoto : photo;
    const saved = (context.createTransaction(payload) as ApiSuccess<SavedTransaction>).data;
    const row = context.findById_('transactions', saved.id);
    assert.equal(context.deleteTransaction(saved.id, row!.updatedAt).ok, true);
    assert.equal((context.createTransaction(payload) as ApiFailure).error?.code, 'CONFLICT');
    assert.equal(context.readAll_('transactions').length, 1);
    assert.equal(context.readAll_('receipts').length, detailed ? 1 : 0);
    assert.equal(root.folders[0].folders[0].files.length, 1);
    assert.equal(context.findById_('transactions', saved.id)!.status, 'deleted');
  });
}

test('mismatch requires explicit confirmation before save', () => {
  const { context } = subject();
  const mismatch = { ...detailedPhoto, amount: 108, receiptSummary: { ...detailedPhoto.receiptSummary, paymentTotalSatang: 10800 } };
  const rejected = context.createTransaction(mismatch);
  assert.equal(rejected.ok, false);
  assert.equal(rejected.error.code, 'RECONCILIATION_REQUIRED');
  assert.equal(context.createTransaction({ ...mismatch, confirmMismatch: true }).ok, true);
});

test('blank optional receipt values normalize safe defaults without inventing a unit price', () => {
  const { context } = subject();
  const payload: ReceiptPayload = { ...detailedPhoto, receiptSummary: { paymentTotalSatang: 10000, receiptDiscountSatang: '', receiptTaxSatang: null, receiptTaxMode: 'unknown', roundingSatang: '' }, amount: 100, items: [{ ...detailedPhoto.items[0], quantity: '', unitPriceSatang: null, baseAmountSatang: null, discountSatang: '', taxSatang: null, taxMode: 'unknown', finalAmountSatang: 10000 }] };
  const result = context.createTransaction(payload);
  assert.equal(result.ok, true);
  const item = context.readAll_('receipt_items').find((row) => row.status === 'active');
  assert.equal(item!.quantity, 1);
  assert.equal(item!.unitPriceSatang, '');
  assert.equal(item!.baseAmountSatang, '');
  assert.equal(item!.discountSatang, 0);
  assert.equal(item!.taxSatang, 0);
  const transaction = context.findById_('transactions', result.data.id);
  assert.equal(transaction!.receiptDiscountSatang, 0);
  assert.equal(transaction!.receiptTaxSatang, 0);
  assert.equal(transaction!.roundingSatang, 0);
});

const silentConsole = { log() {}, error() {}, warn() {} };
const allFiles = (folder: Folder): File[] => folder.files.concat(...folder.folders.map(allFiles));
const manual: TransactionPayload = { ...photo, inputMethod: 'manual', image: undefined, aiConfidence: undefined, aiModel: undefined, amount: 107 };
function savedManual(context: Context) {
  const id = (context.createTransaction(manual) as ApiSuccess<SavedTransaction>).data.id;
  context.updateRow_('transactions', id, { createdAt: '2026-09-01T08:00:00+07:00' });
  return context.findById_('transactions', id)!;
}
const addReceiptPatch = (before: { updatedAt: string }): TransactionPatch => ({
  expectedUpdatedAt: before.updatedAt, businessId: 'household', type: 'expense', date: '2026-09-10', amount: 107, categoryId: 'hh_food', vendor: 'ร้าน', note: '', paymentMethod: 'cash',
  receiptSummary: detailedPhoto.receiptSummary, items: detailedPhoto.items, image: detailedPhoto.image, aiConfidence: 0.8, aiModel: 'test-model'
});

test('editing a transaction without a receipt can add the image, receipt record and items in place', () => {
  const { context, root } = subject();
  context.appendRow_('users', { email: 'member@example.com', displayName: 'Member', role: 'member', active: true });
  context.Session.getActiveUser = () => ({ getEmail: () => 'member@example.com' });
  const before = savedManual(context);
  context.Session.getActiveUser = () => ({ getEmail: () => 'owner@example.com' });
  const result = context.updateTransaction(before.id, addReceiptPatch(before));
  assert.equal(result.ok, true);
  const after = context.findById_('transactions', before.id);
  assert.deepEqual([after!.id, after!.createdAt, after!.createdBy, after!.requestId, after!.status], [before.id, '2026-09-01T08:00:00+07:00', 'member@example.com', before.requestId, 'active']);
  assert.equal(context.readAll_('transactions').length, 1);
  assert.equal(after!.inputMethod, 'photo');
  assert.equal(after!.hasLineItems, true);
  assert.equal(after!.aiModel, 'test-model');
  const files = allFiles(root);
  assert.equal(files.length, 1);
  assert.equal(after!.receiptUrl, files[0].getUrl());
  const parent = context.findById_('receipts', after!.receiptId);
  assert.deepEqual([parent!.status, parent!.commitState, parent!.receiptUrl, parent!.createdBy], ['active', 'committed', files[0].getUrl(), 'member@example.com']);
  assert.equal(context.readAll_('receipt_items').filter((item) => item.transactionId === before.id && item.status === 'active').length, 1);
  context.Session.getActiveUser = () => ({ getEmail: () => 'member@example.com' });
  const detail = context.getTransactionDetail(before.id);
  assert.equal(detail.ok, true);
  assert.equal(detail.data.receipt!.receiptUrl, files[0].getUrl());
});

test('a failed image upload while adding a receipt leaves the transaction and receipt sheets unchanged', () => {
  const { context, root } = subject(silentConsole);
  const before = savedManual(context);
  const snapshot = (sheet: SheetName) => JSON.stringify(context.readAll_(sheet));
  const sheets = (['transactions', 'receipts', 'receipt_items'] as const).map(snapshot);
  root.createFolder = () => { throw new Error('drive down'); };
  const result = context.updateTransaction(before.id, addReceiptPatch(before));
  assert.equal(result.ok, false);
  assert.deepEqual((['transactions', 'receipts', 'receipt_items'] as const).map(snapshot), sheets);
});

test('a sheet failure after the upload trashes the image and leaves the transaction unchanged', () => {
  const { context, root } = subject(silentConsole);
  const before = savedManual(context);
  const original = context.appendRows_;
  context.appendRows_ = (sheet, rows) => { if (sheet === 'receipt_items') throw new Error('sheet down'); return original(sheet, rows); };
  const result = context.updateTransaction(before.id, addReceiptPatch(before));
  assert.equal(result.ok, false);
  assert.deepEqual(context.findById_('transactions', before.id), before);
  assert.equal(allFiles(root).length, 1);
  assert.ok(allFiles(root).every((file) => file.trashed));
  assert.ok(context.readAll_('receipts').every((row) => row.status === 'deleted'));
});

test('adding an image needs receipt items and is refused for transactions that already have a receipt', () => {
  const { context, root } = subject();
  const before = savedManual(context);
  const noItems = addReceiptPatch(before); delete noItems.items; delete noItems.receiptSummary;
  assert.equal((context.updateTransaction(before.id, noItems) as ApiFailure).error.code, 'VALIDATION_ERROR');
  assert.equal((context.updateTransaction(before.id, { note: 'x', aiModel: 'm', expectedUpdatedAt: before.updatedAt }) as ApiFailure).error.code, 'VALIDATION_ERROR');
  const saved = (context.createTransaction(detailedPhoto) as ApiSuccess<SavedTransaction>).data;
  const parent = context.findById_('receipts', saved.receiptId);
  const patch = { ...addReceiptPatch(parent!), expectedUpdatedAt: parent!.updatedAt };
  assert.equal((context.updateTransaction(saved.id, patch) as ApiFailure).error.code, 'VALIDATION_ERROR');
  assert.equal(allFiles(root).length, 1);
  assert.deepEqual(context.findById_('transactions', before.id), before);
});

const activeItems = (context: Context) => context.readAll_('receipt_items').filter((item) => item.status === 'active');

test('adding a receipt to a transaction that already got items through the old edit path keeps only the sent items', () => {
  const { context } = subject();
  const before = savedManual(context);
  const old = addReceiptPatch(before); delete old.image; delete old.aiConfidence; delete old.aiModel;
  assert.equal(context.updateTransaction(before.id, old).ok, true);
  assert.equal(activeItems(context).length, 1);
  const current = context.findById_('transactions', before.id);
  assert.equal(context.updateTransaction(before.id, addReceiptPatch(current!)).ok, true);
  assert.equal(activeItems(context).length, 1);
  assert.equal((context.getTransactionDetail(before.id) as ApiSuccess<TransactionDetail>).data.items.length, 1);
});

test('saving an attached receipt keeps one active row per sent item', () => {
  const { context } = subject();
  const before = savedManual(context);
  const twoItems = { ...addReceiptPatch(before), items: [{ ...detailedPhoto.items[0], finalAmountSatang: 5000 }, { ...detailedPhoto.items[0], lineNo: 2, finalAmountSatang: 5000 }] };
  assert.equal(context.updateTransaction(before.id, twoItems).ok, true);
  assert.equal(activeItems(context).length, 2);
  const parentId = context.findById_('transactions', before.id)!.receiptId;
  const save = (items: ReceiptLineItem[]) => {
    const detail = (context.getTransactionDetail(before.id) as ApiSuccess<TransactionDetail>).data;
    const { image, aiConfidence, aiModel, ...patch } = twoItems;
    return context.updateTransaction(before.id, { ...patch, expectedUpdatedAt: detail.receipt!.updatedAt, items });
  };
  assert.equal(save(twoItems.items).ok, true);
  assert.equal(activeItems(context).length, 2);
  assert.equal(save([{ ...detailedPhoto.items[0] }]).ok, true);
  assert.equal(activeItems(context).length, 1);
  assert.ok(activeItems(context).every((item) => item.receiptId === parentId));
});

test('a failure on the final transaction write restores items saved before the receipt was added', () => {
  const { context, root } = subject(silentConsole);
  const before = savedManual(context);
  const old = addReceiptPatch(before); delete old.image; delete old.aiConfidence; delete old.aiModel;
  context.updateTransaction(before.id, old);
  const current = context.findById_('transactions', before.id);
  const oldItems = JSON.stringify(activeItems(context));
  const original = context.updateRow_;
  context.updateRow_ = (sheet, id, fields) => { if (sheet === 'transactions' && id === before.id && (fields as { receiptId?: string | null }).receiptId) throw new Error('sheet down'); return original(sheet, id, fields); };
  assert.equal(context.updateTransaction(before.id, addReceiptPatch(current!)).ok, false);
  assert.equal(JSON.stringify(activeItems(context)), oldItems);
  assert.deepEqual(context.findById_('transactions', before.id), current);
  assert.ok(allFiles(root).every((file) => file.trashed));
});

test('the duplicate receipt item report is read-only and lists both duplicate patterns', () => {
  const { context } = subject(silentConsole);
  const before = savedManual(context);
  const old = addReceiptPatch(before); delete old.image; delete old.aiConfidence; delete old.aiModel;
  context.updateTransaction(before.id, old);
  const current = context.findById_('transactions', before.id);
  const item = activeItems(context)[0];
  context.appendRow_('receipt_items', { ...item, id: 'copy', receiptId: 'r1' });
  context.appendRow_('receipt_items', { ...item, id: 'copy2', receiptId: 'r1' });
  context.updateRow_('transactions', current!.id, { receiptId: 'r1' });
  const sheets = JSON.stringify((['transactions', 'receipts', 'receipt_items'] as const).map((name) => context.readAll_(name)));
  const report = context.findDuplicateReceiptItems();
  assert.equal(report.ok, true);
  assert.equal(report.data.sameLineCount, 1);
  assert.equal(report.data.unlinkedCount, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(report.data.sameLine[0].itemIds)).sort(), ['copy', 'copy2']);
  assert.deepEqual(JSON.parse(JSON.stringify(report.data.unlinked[0].itemIds)), [item.id]);
  assert.equal(JSON.stringify((['transactions', 'receipts', 'receipt_items'] as const).map((name) => context.readAll_(name))), sheets);
});

test('members cannot run the duplicate receipt item report', () => {
  const { context } = subject();
  context.appendRow_('users', { email: 'member@example.com', displayName: 'Member', role: 'member', active: true });
  context.Session.getActiveUser = () => ({ getEmail: () => 'member@example.com' });
  assert.equal((context.findDuplicateReceiptItems() as ApiFailure).error.code, 'UNAUTHORIZED');
});

// Member (Drive Editor) cases: the web app runs as the signed-in user, so Drive and Sheets calls use the member's rights.
function memberSubject(logs: string[]) {
  const s = subject({ log() {}, warn: (...args) => logs.push(args.join(' ')), error: (...args) => logs.push(args.join(' ')) });
  s.context.appendRow_('users', { email: 'member@example.com', displayName: 'Member', role: 'member', active: true });
  s.context.Session.getActiveUser = () => ({ getEmail: () => 'member@example.com' });
  return s;
}

test('member: a stored business folder id the member cannot open falls back to the shared root/business folder', () => {
  const logs: string[] = [];
  const { context, root } = memberSubject(logs);
  // The id stored on the business row points at a folder only the owner can open (e.g. an older folder outside the shared root).
  context.updateRow_('businesses', 'household', { driveFolderId: 'owner-only' });
  const shared = root.createFolder('household');
  const drive = context.DriveApp.getFolderById;
  context.DriveApp.getFolderById = (id) => { if (id === 'owner-only') throw new Error('Exception: No item with the given ID could be found. Access denied: DriveApp.'); return drive(id); };
  const result = context.createTransaction(photo);
  assert.equal(result.ok, true, JSON.stringify((result as ApiFailure).error));
  assert.equal(shared.folders.find((folder) => folder.name === '2026-09')!.files.length, 1);
  // The stored id is not rewritten by a member, and the original Drive error is logged with its stage.
  assert.equal(context.findById_('businesses', 'household')!.driveFolderId, 'owner-only');
  assert.ok(logs.some((line) => /business_folder/.test(line) && /Access denied/.test(line)), logs.join('\n'));
});

test('member: a business row the member cannot write (protected sheet) does not stop the save', () => {
  const logs: string[] = [];
  const { context, root } = memberSubject(logs);
  context.updateRow_('businesses', 'household', { driveFolderId: '' });
  const update = context.updateRow_;
  context.updateRow_ = (sheet, ...args) => { if (sheet === 'businesses') throw new Error('You are trying to edit a protected cell or object.'); return update(sheet, ...args); };
  const result = context.createTransaction(photo);
  assert.equal(result.ok, true, JSON.stringify((result as ApiFailure).error));
  assert.equal(root.folders.find((folder) => folder.name === 'household')!.folders[0].files.length, 1);
  assert.ok(logs.some((line) => /protected/.test(line)), logs.join('\n'));
});

test('member: a missing year-month folder is created under the shared business folder', () => {
  const { context, root } = memberSubject([]);
  const business = root.createFolder('household');
  context.updateRow_('businesses', 'household', { driveFolderId: business.id });
  assert.equal(context.createTransaction(photo).ok, true);
  assert.deepEqual(business.folders.map((folder) => folder.name), ['2026-09']);
  assert.equal(business.folders[0].files.length, 1);
});

test('owner: the business folder id is remembered on first save', () => {
  const { context, root } = subject({ log() {}, warn() {}, error() {} });
  context.updateRow_('businesses', 'household', { driveFolderId: '' });
  assert.equal(context.createTransaction(photo).ok, true);
  const folder = root.folders.find((item) => item.name === 'household');
  assert.equal(context.findById_('businesses', 'household')!.driveFolderId, folder!.id);
});

test('a real storage failure still reports RECEIPT_STORAGE_ACCESS and logs the stage with the original error', () => {
  const logs: string[] = [];
  const { context } = memberSubject(logs);
  context.DriveApp.getFolderById = () => { throw new Error('Access denied: DriveApp.'); };
  const result = context.createTransaction(photo);
  assert.equal((result as ApiFailure).error.code, 'RECEIPT_STORAGE_ACCESS');
  assert.ok(logs.some((line) => /root_folder/.test(line) && /Access denied: DriveApp/.test(line)), logs.join('\n'));
});

// Drive's own exception text follows the account language, so quota failures are told apart by the account's storage
// numbers first (DriveApp.getStorageUsed / getStorageLimit) and by the "limit exceeded" text second.
const QUOTA_MESSAGE = 'พื้นที่ Google Drive ของบัญชีคุณเต็มแล้ว กรุณาลบไฟล์ที่ไม่ใช้หรือเพิ่มพื้นที่ แล้วลองบันทึกอีกครั้ง';
function failingFileCreate(context: Context, root: Folder, message: string) {
  const business = root.createFolder('household');
  context.updateRow_('businesses', 'household', { driveFolderId: business.id });
  const month = business.createFolder('2026-09');
  month.createFile = () => { throw new Error(message); };
}
const noRows = (context: Context) => (['receipts', 'transactions', 'receipt_items'] as const).every((sheet) => context.readAll_(sheet).length === 0);

for (const message of ['Exception: เกินขีดจำกัด: ไดรฟ์', 'Exception: Limit Exceeded: Drive.', 'Exception: 上限を超えました: ドライブ', 'Exception: The user has exceeded their Drive storage quota']) {
  test(`a Drive storage limit is reported as RECEIPT_STORAGE_QUOTA (${message})`, () => {
    for (const payload of [photo, detailedPhoto]) {
      const logs: string[] = [];
      const { context, root } = memberSubject(logs);
      failingFileCreate(context, root, message);
      const result = context.createTransaction(payload);
      assert.deepEqual(JSON.parse(JSON.stringify((result as ApiFailure).error)), { code: 'RECEIPT_STORAGE_QUOTA', message: QUOTA_MESSAGE });
      assert.ok(noRows(context));
      assert.ok(logs.some((line) => line.startsWith('Receipt image storage issue at file_create: ')), logs.join('\n'));
    }
  });
}

test('a full account is recognised from its storage numbers whatever the exception text says', () => {
  const { context, root } = memberSubject([]);
  failingFileCreate(context, root, 'Exception: ข้อผิดพลาดที่ไม่รู้จัก');
  context.DriveApp.getStorageLimit = () => 15 * 1024 ** 3;
  context.DriveApp.getStorageUsed = () => 15 * 1024 ** 3;
  assert.equal((context.createTransaction(photo) as ApiFailure).error.code, 'RECEIPT_STORAGE_QUOTA');
  assert.ok(noRows(context));
});

test('folder access failures and other file errors keep RECEIPT_STORAGE_ACCESS', () => {
  const access = memberSubject([]);
  access.context.DriveApp.getFolderById = () => { throw new Error('Exception: Access denied: DriveApp.'); };
  assert.equal((access.context.createTransaction(photo) as ApiFailure).error.code, 'RECEIPT_STORAGE_ACCESS');
  const other = memberSubject([]);
  failingFileCreate(other.context, other.root, 'Exception: Unexpected error while getting the method or property createFile');
  other.context.DriveApp.getStorageLimit = () => 15 * 1024 ** 3;
  other.context.DriveApp.getStorageUsed = () => 1024 ** 3;
  const result = other.context.createTransaction(photo);
  assert.equal((result as ApiFailure).error.code, 'RECEIPT_STORAGE_ACCESS');
  assert.equal((result as ApiFailure).error.message, 'ไม่สามารถเข้าถึงโฟลเดอร์เก็บรูปใบเสร็จได้ กรุณาติดต่อเจ้าของ');
  assert.ok(noRows(other.context));
});

test('a detailed card receipt split into installments keeps the receipt on the first row and the tax-inclusive total across all rows', () => {
  const { context } = subject();
  const result = context.createTransaction({ ...detailedPhoto, paymentMethod: 'card', installmentMonths: 3 });
  assert.equal(result.ok, true);
  const active = context.readAll_('transactions').filter((row) => row.status === 'active' && row.commitState === 'committed');
  assert.deepEqual(active.map((row) => [row.date, row.amount, row.note, Boolean(row.receiptId)]), [
    ['2026-09-10', 35.66, '01/03 ผ่อนจ่าย3เดือน 35.66/107', true],
    ['2026-10-10', 35.66, '02/03 ผ่อนจ่าย3เดือน 71.32/107', false],
    ['2026-11-10', 35.68, '03/03 ผ่อนจ่าย3เดือน 107/107', false]
  ]);
  assert.equal(context.createTransaction({ ...detailedPhoto, paymentMethod: 'card', installmentMonths: 3 }).ok, true);
  assert.equal(context.readAll_('transactions').filter((row) => row.status === 'active').length, 3);
  const copy = active[1];
  assert.equal(context.deleteTransaction(copy.id, copy.updatedAt).ok, true);
  assert.equal(context.readAll_('transactions').filter((row) => row.status === 'active').length, 2);
});

test('editing the first installment of a card receipt keeps its split amount, and a plain receipt is still recalculated', () => {
  const { context } = subject();
  const saved = (context.createTransaction({ ...detailedPhoto, paymentMethod: 'card', installmentMonths: 3 }) as ApiSuccess<SavedTransaction>).data;
  const first = context.findById_('transactions', saved.id);
  assert.equal(first!.installmentMonths, 3);
  const parent = context.findById_('receipts', saved.receiptId);
  const edit = { expectedUpdatedAt: parent!.updatedAt, amount: 107, vendor: 'แก้ไข', receiptSummary: detailedPhoto.receiptSummary, items: detailedPhoto.items };
  assert.equal((context.updateTransaction(saved.id, { ...edit, expectedUpdatedAt: first!.updatedAt }) as ApiFailure).error.message, 'รายการผ่อนชำระนี้แก้ไขใบเสร็จไม่ได้');
  assert.equal(context.updateTransaction(saved.id, { expectedUpdatedAt: first!.updatedAt, amount: 35.66, vendor: 'แก้ไข' }).ok, true);
  const edited = context.findById_('transactions', saved.id);
  assert.deepEqual([edited!.amount, edited!.vendor, edited!.note, edited!.receiptId], [35.66, 'แก้ไข', '01/03 ผ่อนจ่าย3เดือน 35.66/107', saved.receiptId]);
  assert.equal(context.findById_('receipts', saved.receiptId)!.updatedAt, parent!.updatedAt);

  const plain = subject().context;
  const plainSaved = (plain.createTransaction(detailedPhoto) as ApiSuccess<SavedTransaction>).data;
  plain.updateRow_('transactions', plainSaved.id, { amount: 1 });
  const plainParent = plain.findById_('receipts', plainSaved.receiptId);
  assert.equal(plain.updateTransaction(plainSaved.id, { ...edit, expectedUpdatedAt: plainParent!.updatedAt }).ok, true);
  assert.equal(plain.findById_('transactions', plainSaved.id)!.amount, 107);
});

test('later installment rows show the first row\'s products and receipt for reference only', () => {
  const { context } = subject();
  const saved = (context.createTransaction({ ...detailedPhoto, paymentMethod: 'card', installmentMonths: 3 }) as ApiSuccess<SavedTransaction>).data;
  const list = () => (context.listTransactions({ from: '2026-09-01', to: '2026-12-31', businessId: 'ALL' }) as ApiSuccess<TransactionList>).data.items;
  const first = list().find((item) => item.id === saved.id);
  const later = list().filter((item) => item.id !== saved.id);
  assert.equal(later.length, 2);
  for (const item of later) {
    assert.deepEqual([item.productName, item.receiptUrl, item.installmentReceiptUrl], ['สินค้า', '', first!.receiptUrl]);
  }
  assert.equal(first!.installmentReceiptUrl, '');
  const copy = context.findById_('transactions', later[0].id);
  for (const patch of [{ image: { base64: 'x', mimeType: 'image/jpeg' } }, { items: detailedPhoto.items, receiptSummary: detailedPhoto.receiptSummary }]) {
    const result = context.updateTransaction(copy!.id, { ...patch, expectedUpdatedAt: copy!.updatedAt });
    assert.equal((result as ApiFailure).error.message, 'รายการผ่อนชำระนี้แก้ไขใบเสร็จไม่ได้');
  }
  assert.equal(context.updateTransaction(copy!.id, { date: copy!.date, amount: 107, vendor: 'ใหม่', expectedUpdatedAt: copy!.updatedAt }).ok, true);
  assert.equal(context.findById_('transactions', copy!.id)!.receiptId, '');
  const deleted = context.findById_('transactions', copy!.id);
  assert.equal(context.deleteTransaction(copy!.id, deleted!.updatedAt).ok, true);
  assert.equal(context.findById_('receipts', saved.receiptId)!.status, 'active');
  assert.equal(context.findById_('transactions', saved.id)!.status, 'active');
  assert.equal(context.readAll_('receipt_items').filter((item) => item.status === 'active').length, 1);
  const firstRow = context.findById_('transactions', saved.id);
  assert.equal(context.deleteTransaction(saved.id, context.findById_('receipts', saved.receiptId)!.updatedAt || firstRow!.updatedAt).ok, true);
  const remaining = list();
  assert.equal(remaining.length, 1);
  assert.deepEqual([remaining[0].productName, remaining[0].installmentReceiptUrl], ['ร้าน', '']);
});

test('a receipt split failing at the second copy leaves nothing listed and a retry completes it once with the receipt reference', () => {
  const { context } = subject();
  const original = context.appendRow_;
  let seen = 0;
  context.appendRow_ = function (this: unknown, sheet, row) {
    if (sheet === 'transactions' && (row as RowPatch<TransactionRow>).installmentMonths === 3 && ++seen === 2) throw new Error('write failed');
    // Cast: arguments (IArguments) passed on as the wrapped function's parameter tuple.
    return original.apply(this, arguments as unknown as Parameters<typeof original>);
  } as typeof original;
  const payload: TransactionPayload = { ...detailedPhoto, paymentMethod: 'card', installmentMonths: 3 };
  assert.equal(context.createTransaction(payload).ok, false);
  const list = () => (context.listTransactions({ from: '2026-01-01', to: '2027-12-31', businessId: 'ALL' }) as ApiSuccess<TransactionList>).data.items;
  assert.deepEqual(list(), []);
  const saved = context.createTransaction(payload);
  assert.equal(saved.ok, true);
  assert.equal(context.createTransaction(payload).ok, true);
  const items = list().sort((left, right) => left.date.localeCompare(right.date));
  assert.deepEqual(items.map((item) => [item.date, item.amount, item.note, item.installmentMonths, Boolean(item.receiptUrl), Boolean(item.installmentReceiptUrl)]), [
    ['2026-09-10', 35.66, '01/03 ผ่อนจ่าย3เดือน 35.66/107', 3, true, false],
    ['2026-10-10', 35.66, '02/03 ผ่อนจ่าย3เดือน 71.32/107', 3, false, true],
    ['2026-11-10', 35.68, '03/03 ผ่อนจ่าย3เดือน 107/107', 3, false, true]
  ]);
  assert.equal(context.readAll_('receipts').filter((row) => row.status === 'active').length, 1);
  assert.equal(context.readAll_('receipt_items').filter((row) => row.status === 'active').length, 1);
});

test('a business row that cannot be found while saving the image is reported as a missing business (#84)', () => {
  const { context, root } = subject({ log() {}, warn() {}, error() {} });
  assert.throws(() => context.saveReceiptImage_({ businessId: 'no_such_business', date: '2026-09-10', image: { base64: 'AAAA', mimeType: 'image/jpeg' } } as Parameters<Context['saveReceiptImage_']>[0], 'tx-1'),
    (error: AppError) => error.code === 'VALIDATION_ERROR' && error.message === 'ไม่พบบัญชีนี้');
  assert.equal(root.folders.length, 0);
});

test('a new receipt row that cannot be read back is a reload conflict; the image and pending row stay for a retry (#87)', () => {
  const { context, root } = subject({ log() {}, warn() {}, error() {} });
  const findById = context.findById_;
  context.findById_ = ((sheet: SheetName, id: string) => sheet === 'receipts' ? null : findById(sheet, id)) as typeof context.findById_;
  const result = context.createTransaction(detailedPhoto) as ApiFailure;
  assert.deepEqual([result.error.code, result.error.message], ['CONFLICT', 'ข้อมูลมีการเปลี่ยนแปลง กรุณาโหลดใหม่']);
  assert.deepEqual(allFiles(root).map((file) => file.trashed), [false]);
  assert.deepEqual(context.readAll_('receipts').map((row) => row.commitState), ['pending']);
  assert.equal(context.readAll_('transactions').length, 0);
  // The same request completes once the row can be read.
  context.findById_ = findById;
  assert.equal(context.createTransaction(detailedPhoto).ok, true);
  assert.deepEqual(context.readAll_('receipts').map((row) => row.commitState), ['committed']);
});

// Stops the script after the nth installment copy is committed, like the execution time limit: no later write and no
// cleanup runs. restore() lets writes through again for the retry.
function haltAfterCommittedCopies(context: Context, nth: number) {
  const methods = context as unknown as Record<string, (...args: unknown[]) => unknown>;
  const originals = { appendRow_: methods.appendRow_, updateRow_: methods.updateRow_ };
  let committed = 0;
  let halted = false;
  methods.appendRow_ = function (this: unknown, ...args: unknown[]) {
    if (halted) throw new Error('halted');
    return originals.appendRow_.apply(this, args);
  };
  methods.updateRow_ = function (this: unknown, ...args: unknown[]) {
    if (halted) throw new Error('halted');
    const result = originals.updateRow_.apply(this, args);
    const row = context.findById_('transactions', args[1] as string);
    if (args[0] === 'transactions' && (args[2] as RowPatch<TransactionRow>).commitState === 'committed' && row && !row.receiptId && Number(row.installmentMonths) > 0 && ++committed === nth) halted = true;
    return result;
  };
  return () => { methods.appendRow_ = originals.appendRow_; methods.updateRow_ = originals.updateRow_; };
}
const listAll = (context: Context): TransactionList => JSON.parse(JSON.stringify((context.listTransactions({ from: '2026-01-01', to: '2027-12-31', businessId: 'ALL' }) as ApiSuccess<TransactionList>).data));
const dashboardOf = (context: Context, anchorDate: string): Dashboard => JSON.parse(JSON.stringify((context.getDashboard({ businessId: 'ALL', range: 'month', anchorDate }) as ApiSuccess<Dashboard>).data));
const profitOf = (context: Context, month: string): ProfitLoss => JSON.parse(JSON.stringify((context.getProfitLoss({ businessId: 'ALL', month }) as ApiSuccess<ProfitLoss>).data));
const sumOf = (values: number[]) => values.reduce((sum, value) => sum + value, 0);

for (const [label, payload] of [
  ['a manual', { ...photo, inputMethod: 'manual', image: undefined, aiConfidence: undefined, aiModel: undefined, amount: 3000, paymentMethod: 'card', installmentMonths: 3 }],
  ['a receipt', { ...detailedPhoto, paymentMethod: 'card', installmentMonths: 3 }]
] as [string, TransactionPayload][]) {
  for (const nth of [1, 2]) {
    test(`${label} split stopped without an error after ${nth} committed copies lists nothing until the retry completes it (#95)`, () => {
      const { context } = subject({ log() {}, warn() {}, error() {} });
      const restore = haltAfterCommittedCopies(context, nth);
      context.createTransaction(payload);
      restore();
      // The stopped state: copies committed, the first row (or the receipt) still pending.
      assert.equal(context.readAll_('transactions').filter((row) => row.status === 'active' && !row.receiptId && row.commitState === 'committed' && Number(row.installmentMonths) > 0 && row.date > payload.date).length, nth);
      assert.deepEqual(listAll(context).items, []);
      assert.deepEqual(listAll(context).summary, { income: 0, expense: 0, net: 0 });
      for (const anchor of ['2026-09-10', '2026-10-10', '2026-11-10']) {
        const dashboard = dashboardOf(context, anchor);
        assert.deepEqual([dashboard.summary.expense, dashboard.byCategory, dashboard.recent], [0, [], []]);
        const profit = profitOf(context, anchor.slice(0, 7));
        assert.equal(sumOf(profit.totals.expense), 0);
        assert.equal(sumOf(profit.expense.flatMap((row) => row.amounts)), 0);
        assert.deepEqual(profit.byPayment, []);
      }

      // The retry completes it; a repeated send of the same request then adds nothing.
      assert.equal(context.createTransaction(payload).ok, true);
      assert.equal(context.createTransaction(payload).ok, true);
      const items = listAll(context).items.sort((left, right) => left.date.localeCompare(right.date));
      assert.deepEqual(items.map((item) => [item.date, item.note.slice(0, 5), item.installmentMonths]), [
        ['2026-09-10', '01/03', 3], ['2026-10-10', '02/03', 3], ['2026-11-10', '03/03', 3]
      ]);
      assert.equal(Math.round(sumOf(items.map((item) => item.amount)) * 100), Math.round(Number(payload.amount) * 100));
      // The dashboard's month range covers the whole year.
      assert.equal(Math.round(dashboardOf(context, payload.date).summary.expense * 100), Math.round(Number(payload.amount) * 100));
      for (const item of items) assert.equal(sumOf(profitOf(context, item.date.slice(0, 7)).totals.expense), item.amount);
    });
  }
}
