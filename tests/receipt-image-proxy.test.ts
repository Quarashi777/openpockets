import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { loadAppsScript } from './helpers/apps-script-env.ts';
import { FakeSpreadsheet, createSpreadsheetApp } from './helpers/fake-spreadsheet.ts';

const src = (name: string) => path.resolve(import.meta.dirname, '..', 'dist', name);

function subject() {
  const spreadsheet = new FakeSpreadsheet();
  const reads: string[] = [];
  const files: Record<string, string> = { f1: 'one', f2: 'two', f3: 'three', secret: 'private', s1: 'source', doc: 'not an image' };
  const DriveApp = { getFileById(id: string) {
    reads.push(id);
    if (!files[id]) throw new Error('File not found');
    return { getBlob: () => ({ getContentType: () => id === 'doc' ? 'application/pdf' : 'image/jpeg', getBytes: () => Array.from(Buffer.from(files[id])) }) };
  } };
  const context = loadAppsScript(['Config.js', 'SheetRepo.js', 'ApiResponse.js', 'AuthService.js', 'MasterService.js', 'SavingsService.js', 'GeneralSettings.js', 'AiProviders.js', 'AiProviderAnthropic.js', 'AiProviderGemini.js', 'AiProviderOpenAiCompat.js', 'DateService.js', 'ReceiptCalculation.js', 'TransactionService.js', 'DashboardService.js', 'ReceiptService.js'].map(src), {
    SpreadsheetApp: createSpreadsheetApp(spreadsheet), Session: { getActiveUser: () => ({ getEmail: (): string => 'owner@example.com' }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) }, DriveApp,
    Utilities: { getUuid: () => 'uuid', formatDate: () => '2026-09-10T12:00:00+07:00', base64Encode: (bytes: number[]) => Buffer.from(bytes).toString('base64') }, Date,
    console: { log() {}, warn() {}, error() {} }
  });
  context.initializeSheets_();
  context.appendRow_('users', { email: 'member@example.com', displayName: 'Member', role: 'member', active: true });
  const row = (fields: Partial<TransactionRow>) => context.appendRow_('transactions', Object.assign({ businessId: 'household', type: 'expense', date: '2026-09-10', amount: 10, categoryId: 'hh_food',
    createdBy: 'owner@example.com', status: 'active', commitState: 'committed', receiptId: '', receiptFileId: '', receiptUrl: '', installmentMonths: 0, requestId: '' }, fields));
  row({ id: 'tx-one', receiptFileId: 'f1' });
  row({ id: 'tx-none' });
  row({ id: 'tx-multi', receiptFileId: 'f1,f2,f3' });
  row({ id: 'tx-doc', receiptFileId: 'doc' });
  row({ id: 'tx-deleted', receiptFileId: 'secret', status: 'deleted' });
  row({ id: 'tx-pending', receiptFileId: 'secret', commitState: 'pending' });
  context.appendRow_('receipts', { id: 'rc-1', status: 'active', commitState: 'committed', receiptFileId: 's1' });
  row({ id: 'tx-source', receiptId: 'rc-1', receiptFileId: 's1', installmentMonths: 3, requestId: 'req-1' });
  row({ id: 'tx-later', installmentMonths: 3, requestId: 'req-1', date: '2026-10-10' });
  context.appendRow_('receipts', { id: 'rc-2', status: 'active', commitState: 'pending', receiptFileId: 'secret' });
  row({ id: 'tx-receipt-pending', receiptId: 'rc-2', receiptFileId: 'secret' });
  // A split stopped part way (#95): the later row is committed, its first row's receipt is not, so the list shows neither.
  context.appendRow_('receipts', { id: 'rc-3', status: 'active', commitState: 'pending', receiptFileId: 'secret' });
  row({ id: 'tx-waiting-source', receiptId: 'rc-3', receiptFileId: 'secret', installmentMonths: 3, requestId: 'req-3' });
  row({ id: 'tx-waiting', installmentMonths: 3, requestId: 'req-3', date: '2026-10-10' });
  const as = (email: string) => { context.Session.getActiveUser = () => ({ getEmail: () => email }); };
  // Cast: the request is given as the client may send it, including fields and values the type does not allow.
  const image = (params: unknown) => JSON.parse(JSON.stringify(context.getReceiptImage(params as unknown as ReceiptImageParams))) as ApiResponse<ReceiptImage>;
  return { context, reads, as, image };
}

const decoded = (result: ApiResponse<ReceiptImage>) => Buffer.from((result as ApiSuccess<ReceiptImage>).data.base64, 'base64').toString();

test('the owner and a member both get each image of a listed record by its position, in attach order', () => {
  const s = subject();
  for (const email of ['owner@example.com', 'member@example.com']) {
    s.as(email);
    const result = s.image({ transactionId: 'tx-one', index: 0 });
    assert.equal(decoded(result), 'one');
    assert.equal((result as ApiSuccess<ReceiptImage>).data.mimeType, 'image/jpeg');
    assert.deepEqual([0, 1, 2].map((index) => decoded(s.image({ transactionId: 'tx-multi', index }))), ['one', 'two', 'three']);
  }
});

test('a later installment row shows the first row\'s receipt, as the list does', () => {
  const s = subject();
  s.as('member@example.com');
  assert.equal(decoded(s.image({ transactionId: 'tx-later', index: 0 })), 'source');
});

test('a file id in the request is never read: only ids stored on a visible record are', () => {
  const s = subject();
  for (const email of ['owner@example.com', 'member@example.com']) {
    s.as(email);
    assert.equal(decoded(s.image({ transactionId: 'tx-one', index: 0, fileId: 'secret' })), 'one');
    for (const params of [{ fileId: 'secret' }, { transactionId: 'secret', index: 0 }, { transactionId: 'tx-none', index: 0 }, { transactionId: 'tx-deleted', index: 0 }, { transactionId: 'tx-pending', index: 0 },
      { transactionId: 'tx-receipt-pending', index: 0 }, { transactionId: 'tx-waiting', index: 0 }, { transactionId: 'tx-waiting-source', index: 0 },
      { transactionId: 'tx-multi', index: 3 }, { transactionId: 'tx-multi', index: -1 }, { transactionId: 'tx-multi', index: 1.5 }, { transactionId: 'tx-multi' }, { transactionId: 'tx-multi', index: '0; secret' }, null]) {
      assert.equal(s.image(params).ok, false, JSON.stringify(params));
    }
  }
  assert.equal(s.reads.includes('secret'), false);
});

test('a stored file that is not an image is not returned', () => {
  const s = subject();
  const result = s.image({ transactionId: 'tx-doc', index: 0 }) as ApiFailure;
  assert.equal(result.error.code, 'RECEIPT_IMAGE_UNAVAILABLE');
});

test('an account that is not a registered user gets nothing', () => {
  const s = subject();
  s.as('stranger@example.com');
  assert.equal(s.image({ transactionId: 'tx-one', index: 0 }).ok, false);
  assert.deepEqual(s.reads, []);
});
