import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import path from 'node:path';
import test from 'node:test';
import { loadAppsScript } from './helpers/apps-script-env.ts';
import { FakeSpreadsheet, createSpreadsheetApp } from './helpers/fake-spreadsheet.ts';
const src = (name: string) => path.resolve(import.meta.dirname, '..', 'dist', name);

// The receipt writer (src/ReceiptWriter.ts) is the same project deployed a second time, running as the owner. Here one
// context runs the app as the member and another runs the same code as the owner (the writer deployment); they share the
// spreadsheet and the Script Properties, as the two deployments of one project do. Ported from the owner's own app.
const OWNER = 'owner@example.com';
const MEMBER = 'member@example.com';
const SECRET = 'test-secret-value';
const WRITER_URL = 'https://script.google.com/macros/s/AKfycbWriterTest_123-abc/exec';
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString('base64');
const signed = (buffer: Buffer) => Array.from(buffer, (b) => (b > 127 ? b - 256 : b));
const APP_FILES = ['Config.js', 'SheetRepo.js', 'ApiResponse.js', 'AuthService.js', 'MasterService.js', 'SavingsService.js', 'GeneralSettings.js', 'AiProviders.js', 'AiProviderAnthropic.js', 'AiProviderGemini.js', 'AiProviderOpenAiCompat.js', 'DateService.js', 'ReceiptCalculation.js', 'TransactionService.js', 'DashboardService.js', 'ReceiptService.js', 'ReceiptWriter.js'];

function utilities(uuid: () => string) {
  return {
    getUuid: () => uuid(),
    formatDate: (_date: Date, _tz: string, format: string) => format === 'yyyy-MM-dd' ? '2026-09-10' : '2026-09-10T12:00:00+07:00',
    newBlob: (bytes: number[], mime: string, name: string) => ({ bytes, mime, name }),
    base64Decode: (value: string) => signed(Buffer.from(value, 'base64')),
    base64Encode: (bytes: number[]) => Buffer.from(bytes.map((b) => b & 255)).toString('base64'),
    base64EncodeWebSafe: (bytes: number[]) => Buffer.from(bytes.map((b) => b & 255)).toString('base64url'),
    computeHmacSha256Signature: (value: string, key: string) => signed(crypto.createHmac('sha256', key).update(value).digest()),
    computeDigest: (_alg: string, value: string) => signed(crypto.createHash('sha256').update(value).digest()),
    DigestAlgorithm: { SHA_256: 'SHA_256' }
  };
}

// Fields are declared only (declare emits no class field).
class Iterator<T> { declare items: T[]; constructor(items: Iterable<T>) { this.items = [...items]; } hasNext() { return this.items.length > 0; } next() { return this.items.shift(); } }
/** A fake Drive file or folder with the DriveApp methods the app and the writer call. */
interface DriveItem {
  kind: 'file' | 'folder'; id: string; name: string; owner: string; parent: DriveItem | null; trashed: boolean; created: Date;
  folders: DriveItem[]; files: DriveItem[]; mime: string; bytes?: number[];
  getId(): string; getName(): string; getUrl(): string; getOwner(): { getEmail(): string }; getParents(): Iterator<DriveItem>;
  getDateCreated(): Date; getMimeType(): string; setTrashed(value: boolean): void; getFoldersByName(n: string): Iterator<DriveItem>;
  createFolder(n: string): DriveItem; createFile(blob: { name: string; bytes: number[] }): DriveItem;
}
interface FakeDrive {
  sequence: number; byId: Record<string, DriveItem>; now: number; user: string; root: DriveItem;
  /** When set, createFile throws for the calls it returns true for. */
  failCreate?: () => boolean;
  app: { getFolderById(id: string): DriveItem; getFileById(id: string): DriveItem; getStorageLimit(): number; getStorageUsed(): number };
}
/** The writer deployment as the tests drive it: doPost gets only postData.contents and returns the ContentService mock's output. */
type WriterDeployment = { doPost(e: { postData: { contents: string } }): { text: string } };

function makeDrive() {
  // root and app are set below, once node exists.
  const drive = { sequence: 0, byId: {}, now: Date.now(), user: OWNER } as FakeDrive;
  const node = (kind: DriveItem['kind'], name: string, owner: string, parent: DriveItem | null): DriveItem => {
    // The methods are added just below.
    const item = { kind, id: `${kind}-${++drive.sequence}-abcdefgh`, name, owner, parent, trashed: false, created: new Date(drive.now), folders: [], files: [], mime: 'image/jpeg' } as unknown as DriveItem;
    Object.assign(item, {
      getId: () => item.id, getName: () => item.name, getUrl: () => `https://drive.test/${item.id}`, getOwner: () => ({ getEmail: () => item.owner }),
      getParents: () => new Iterator(item.parent ? [item.parent] : []), getDateCreated: () => item.created, getMimeType: () => item.mime,
      setTrashed: (value) => { item.trashed = value; },
      getFoldersByName: (n) => new Iterator(item.folders.filter((f) => f.name === n)),
      createFolder: (n) => { const f = node('folder', n, drive.user, item); item.folders.push(f); return f; },
      createFile: (blob) => { if (drive.failCreate && drive.failCreate()) throw new Error('drive failure'); const f = node('file', blob.name, drive.user, item); f.bytes = blob.bytes; item.files.push(f); return f; }
    } satisfies Partial<DriveItem>);
    drive.byId[item.id] = item; return item;
  };
  drive.root = node('folder', 'receipts', OWNER, null);
  drive.app = {
    getFolderById: (id) => drive.byId[id], getFileById: (id) => { if (!drive.byId[id]) throw new Error('missing'); return drive.byId[id]; },
    getStorageLimit: () => 100, getStorageUsed: () => 0
  };
  return drive;
}

type PropertyStore = Record<string, string | null>;
function properties(initial: PropertyStore) {
  const store = { ...initial };
  return { store, api: { getProperty: (k: string) => (k in store ? store[k] : null), setProperty: (k: string, v: string) => { store[k] = v; }, deleteProperty: (k: string) => { delete store[k]; }, getProperties: () => ({ ...store }) } };
}
type Properties = ReturnType<typeof properties>;

function sheetsService(spreadsheet: FakeSpreadsheet) {
  return { Spreadsheets: { Values: { batchGet(_id: string, options: { ranges: string[] }) { return { valueRanges: options.ranges.map((range) => ({ range, values: spreadsheet.getSheetByName(range.match(/'([^']+)'/)![1])!.values })) }; } } } };
}

// One context per deployment. activeUser is who is signed in (the member in the app; nobody in the writer deployment);
// the writer runs as the owner, so Drive items it creates belong to the owner.
function loadProject(spreadsheet: FakeSpreadsheet, drive: FakeDrive, props: Properties, activeUser: string, extra: object) {
  let uuid = 0;
  const logs: string[] = [];
  const capture = (...args: unknown[]) => logs.push(args.join(' '));
  const context = loadAppsScript(APP_FILES.map(src), {
    SpreadsheetApp: createSpreadsheetApp(spreadsheet), Sheets: sheetsService(spreadsheet),
    Session: { getActiveUser: () => ({ getEmail: () => activeUser }), getEffectiveUser: () => ({ getEmail: () => activeUser || OWNER }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    ContentService: { createTextOutput: (text: string) => ({ text, setMimeType() { return this; } }), MimeType: { JSON: 'json' } },
    DriveApp: drive.app, PropertiesService: { getScriptProperties: () => props.api },
    Utilities: utilities(() => `123e4567-e89b-42d3-a456-${String(++uuid).padStart(12, '0')}`),
    console: { log: capture, warn: capture, error: capture, info: capture }, ...extra
  });
  (context as typeof context & { Date: DateConstructor }).Date = class extends Date { static now() { return drive.now; } } as DateConstructor;
  return { context, logs };
}

// One project, so one script lock for both deployments (LockService.getScriptLock is per project). Like Apps Script, a
// waitLock while another execution holds it throws once the wait runs out. User locks are per user, kept apart here.
function projectLocks() {
  const held = { script: false };
  const lock = (key: 'script') => ({
    waitLock() { if (held[key]) throw new Error('Lock timeout: another process was holding the lock for too long.'); held[key] = true; },
    releaseLock() { held[key] = false; }
  });
  return { held, LockService: { getScriptLock: () => lock('script'), getUserLock: () => ({ waitLock() {}, releaseLock() {} }) } };
}

function setup(initial: PropertyStore) {
  const drive = makeDrive();
  const locks = projectLocks();
  const spreadsheet = new FakeSpreadsheet(); spreadsheet.getId = () => 'writer-test-sheet';
  const props = properties(initial);
  const fetches: { url: string; body: Record<string, string> }[] = [];
  const writerProject = loadProject(spreadsheet, drive, props, '', { LockService: locks.LockService });
  const writer: WriterDeployment = {
    doPost: (e) => { const user = drive.user; drive.user = OWNER; try { return writerProject.context.doPost(e as GoogleAppsScript.Events.DoPost) as unknown as { text: string }; } finally { drive.user = user; } }
  };
  const app = loadProject(spreadsheet, drive, props, MEMBER, { LockService: locks.LockService,
    UrlFetchApp: { fetch: (url: string, options: { payload: string }) => { fetches.push({ url, body: JSON.parse(options.payload) }); const reply = writer.doPost({ postData: { contents: options.payload } }); return { getContentText: () => reply.text, getResponseCode: () => 200 }; } }
  });
  const context = app.context;
  drive.user = OWNER;
  context.initializeSheets_();
  context.updateRow_('settings', 'drive_root_folder_id', { value: drive.root.id });
  // initializeSheets_ registers whoever runs it as the owner: here that is the member, so the roles are set right after.
  context.updateRow_('users', MEMBER, { role: 'member' });
  context.appendRow_('users', { email: OWNER, displayName: 'Owner', role: 'owner', active: true });
  drive.user = MEMBER;
  return { context, drive, props, writer, fetches, locks, logs: app.logs.concat(writerProject.logs), writerLogs: writerProject.logs };
}

function post(writer: WriterDeployment, body: object) {
  return JSON.parse(writer.doPost({ postData: { contents: JSON.stringify(body) } }).text);
}

const photo: TransactionPayload = { requestId: '123e4567-e89b-42d3-a456-426614174000', businessId: 'household', type: 'expense', date: '2026-09-10', amount: 125, categoryId: 'hh_food', vendor: 'ร้าน', paymentMethod: 'cash', inputMethod: 'photo', image: { base64: JPEG, mimeType: 'image/jpeg' }, aiConfidence: 0.8, aiModel: 'test-model' };
/** A receipt payload whose summary and lines the test reads back. */
type ReceiptPayload = TransactionPayload & { receiptSummary: ReceiptSummary; items: ReceiptLineItem[] };
const writerOn: PropertyStore = { RECEIPT_WRITER_URL: WRITER_URL, RECEIPT_WRITER_SECRET: SECRET };

const allFiles = (folder: DriveItem): DriveItem[] => [...folder.files, ...folder.folders.flatMap(allFiles)];
const allFolders = (folder: DriveItem): DriveItem[] => [...folder.folders, ...folder.folders.flatMap(allFolders)];

test('without a writer URL the image is saved as the signed-in user and the writer is never called', () => {
  for (const initial of [{}, { RECEIPT_WRITER_SECRET: SECRET }] as PropertyStore[]) {
    const { context, drive, fetches } = setup(initial);
    assert.equal(context.createTransaction(photo).ok, true);
    assert.equal(fetches.length, 0);
    const files = allFiles(drive.root);
    assert.equal(files.length, 1);
    assert.equal(files[0].owner, MEMBER);
  }
});

test('the writer saves while the app holds the project script lock (both deployments share one project lock)', () => {
  const { context, drive, locks } = setup(writerOn);
  const saved = context.createTransaction(photo);
  assert.equal(saved.ok, true, JSON.stringify((saved as ApiFailure).error));
  assert.equal(allFiles(drive.root).length, 1);
  assert.equal(locks.held.script, false);
});

test('a writer URL without the secret refuses to save and does not fall back', () => {
  const { context, drive, fetches, logs } = setup({ RECEIPT_WRITER_URL: WRITER_URL });
  const result = context.createTransaction(photo);
  assert.equal(result.ok, false);
  assert.equal((result as ApiFailure).error.code, 'RECEIPT_STORAGE_ACCESS');
  assert.match((result as ApiFailure).error.message, /การตั้งค่าที่เก็บรูปใบเสร็จไม่ครบถ้วน/);
  assert.equal(fetches.length, 0);
  assert.equal(allFiles(drive.root).length + allFolders(drive.root).length, 0);
  assert.equal(context.readAll_('transactions').length, 0);
  assert.ok(!(logs.join(' ') + JSON.stringify(result)).includes(WRITER_URL));
});

test('with a writer URL the image and its folders are stored as the owner', () => {
  const { context, drive, fetches, logs } = setup(writerOn);
  const saved = context.createTransaction(photo);
  assert.equal(saved.ok, true, JSON.stringify((saved as ApiFailure).error));
  assert.equal(fetches.length, 1);
  assert.equal(fetches[0].url, WRITER_URL);
  const files = allFiles(drive.root);
  assert.equal(files.length, 1);
  assert.equal(files[0].owner, OWNER);
  assert.ok(allFolders(drive.root).every((folder) => folder.owner === OWNER));
  assert.deepEqual(allFolders(drive.root).map((f) => f.name), ['household', '2026-09']);
  const row = context.findById_('transactions', (saved as ApiSuccess<SavedTransaction>).data.id);
  assert.equal(row!.receiptFileId, files[0].id);
  assert.equal(row!.receiptUrl, files[0].getUrl());
  assert.ok(logs.every((line) => !line.includes(SECRET) && !line.includes(WRITER_URL)));
});

test('the writer reuses an owner folder but not a member-owned folder of the same name', () => {
  const { context, drive } = setup(writerOn);
  const memberFolder = drive.root.createFolder('household');
  assert.equal(context.createTransaction(photo).ok, true);
  assert.equal(memberFolder.folders.length, 0);
  assert.equal(drive.root.folders.filter((f) => f.name === 'household' && f.owner === OWNER).length, 1);
});

test('a writer failure is reported and does not fall back to saving as the member', () => {
  const { context, drive, props } = setup(writerOn);
  // The app signs with one secret while the writer deployment reads another: the writer refuses with BAD_SIGNATURE.
  const getProperty = props.api.getProperty; let calls = 0;
  props.api.getProperty = (key: string) => key === 'RECEIPT_WRITER_SECRET' && ++calls === 1 ? 'wrong-secret' : getProperty(key);
  const result = context.createTransaction(photo);
  assert.equal(result.ok, false);
  assert.equal((result as ApiFailure).error.code, 'RECEIPT_STORAGE_ACCESS');
  assert.equal(allFiles(drive.root).length, 0);
  assert.equal(context.readAll_('transactions').length, 0);
});

test('a rolled-back save asks the writer to trash the new image', () => {
  const { context, drive } = setup(writerOn);
  const append = context.appendRow_;
  context.appendRow_ = (name, row) => { if (name === 'transactions') throw new Error('sheet failure'); return append(name, row); };
  assert.equal(context.createTransaction(photo).ok, false);
  const files = allFiles(drive.root);
  assert.equal(files.length, 1);
  assert.equal(files[0].trashed, true);
});

function signedCreate(overrides: WriterRequest = {}, secret = SECRET, now = Date.now()) {
  const body: WriterRequest = { action: 'create', ts: String(now), nonce: crypto.randomUUID(), businessId: 'household', date: '2026-09-10', transactionId: crypto.randomUUID(), base64: JPEG, ...overrides };
  const digest = crypto.createHash('sha256').update(body.base64 as string).digest('hex');
  body.sig = overrides.sig !== undefined ? overrides.sig : crypto.createHmac('sha256', secret).update(['create', body.ts, body.nonce, body.businessId, body.date, body.transactionId, digest].join('\n')).digest('base64url');
  return body;
}

test('the writer accepts a valid signed create', () => {
  const { writer, drive } = setup(writerOn);
  const reply = post(writer, signedCreate({}, SECRET, drive.now));
  assert.equal(reply.ok, true);
  assert.equal(allFiles(drive.root).length, 1);
  assert.equal(allFiles(drive.root)[0].owner, OWNER);
});

test('the writer refuses unsigned, wrongly signed, stale, replayed, oversized, non-JPEG and malformed requests', () => {
  const { writer, drive } = setup(writerOn);
  const now = drive.now;
  const cases = [
    [{ ...signedCreate({}, SECRET, now), sig: undefined }, 'BAD_SIGNATURE'],
    [{ ...signedCreate({}, SECRET, now), sig: '' }, 'BAD_SIGNATURE'],
    [signedCreate({}, 'other-secret', now), 'BAD_SIGNATURE'],
    [signedCreate({}, SECRET, now - 6 * 60 * 1000), 'STALE'],
    [signedCreate({}, SECRET, now + 6 * 60 * 1000), 'STALE'],
    [{ ...signedCreate({}, SECRET, now), ts: undefined }, 'STALE'],
    [signedCreate({ base64: Buffer.from([1, 2, 3, 4]).toString('base64') }, SECRET, now), 'NOT_JPEG'],
    [signedCreate({ base64: Buffer.alloc(10 * 1024 * 1024 + 3, 0xff).toString('base64') }, SECRET, now), 'TOO_LARGE'],
    [signedCreate({ businessId: '../root' }, SECRET, now), 'BAD_REQUEST'],
    [signedCreate({ date: '2026-02-30' }, SECRET, now), 'BAD_REQUEST'],
    [signedCreate({ transactionId: 'x' }, SECRET, now), 'BAD_REQUEST'],
    [{ ...signedCreate({}, SECRET, now), nonce: 'short' }, 'BAD_REQUEST'],
    [{ ...signedCreate({}, SECRET, now), action: 'list' }, 'BAD_REQUEST']
  ] as [WriterRequest, string][];
  for (const [body, expected] of cases) assert.equal(post(writer, body).error, expected, expected);
  assert.equal(JSON.parse(writer.doPost({ postData: { contents: 'not json' } }).text).error, 'INTERNAL');
  // A signed body whose image was swapped fails the signature.
  const swapped = signedCreate({}, SECRET, now); swapped.base64 = Buffer.from([0xff, 0xd8, 0xff, 9]).toString('base64');
  assert.equal(post(writer, swapped).error, 'BAD_SIGNATURE');
  const once = signedCreate({}, SECRET, now);
  assert.equal(post(writer, once).ok, true);
  assert.equal(post(writer, once).error, 'REPLAY');
  assert.equal(allFiles(drive.root).length, 1);
  const replies = cases.map(([body]) => JSON.stringify(post(writer, body)));
  assert.ok(replies.every((text) => !text.includes(SECRET) && !text.includes(drive.root.id)));
});

test('the writer accepts nothing while the project has no secret', () => {
  const { writer, drive } = setup({});
  // Signed with an empty key, which is what a missing secret would compare against if it were allowed.
  assert.equal(post(writer, signedCreate({}, '', drive.now)).error, 'INTERNAL');
  assert.equal(allFiles(drive.root).length, 0);
});

test('the writer prunes old nonces and trashes only its own recent images under the root', () => {
  const { writer, drive, props } = setup(writerOn);
  props.store.nonce_old = String(drive.now - 11 * 60 * 1000);
  const created = post(writer, signedCreate({}, SECRET, drive.now));
  assert.equal('nonce_old' in props.store, false);
  const trash = (fileId: string) => {
    const nonce = crypto.randomUUID(); const ts = String(drive.now);
    return post(writer, { action: 'trash', ts, nonce, fileId, sig: crypto.createHmac('sha256', SECRET).update(['trash', ts, nonce, fileId].join('\n')).digest('base64url') });
  };
  const memberFile = drive.root.createFile({ name: 'm.jpg', bytes: [] });
  assert.equal(trash(memberFile.id).error, 'NOT_ALLOWED');
  const old = drive.byId[created.fileId]; const realCreated = old.created;
  old.created = new Date(drive.now - 16 * 60 * 1000);
  assert.equal(trash(created.fileId).error, 'NOT_ALLOWED');
  old.created = realCreated;
  assert.equal(trash(created.fileId).ok, true);
  assert.equal(old.trashed, true);
});

test('a writer URL without the secret also refuses a detailed receipt before any write', () => {
  // Its line has no businessId, which ReceiptLineItem requires: the server takes the payload's (TransactionService.ts).
  const detailed = {
    ...photo, amount: 107,
    receiptSummary: { paymentTotalSatang: 10700, receiptDiscountSatang: 0, receiptTaxSatang: 700, receiptTaxMode: 'exclusive', roundingSatang: 0 },
    items: [{ lineNo: 1, name: 'สินค้า', quantity: 2, unitPriceSatang: 5000, baseAmountSatang: 10000, discountSatang: 0, taxSatang: 0, taxMode: 'none', categoryId: 'hh_food', finalAmountSatang: 10000, source: 'ai' }]
  } as ReceiptPayload;
  const { context, drive, fetches } = setup({ RECEIPT_WRITER_URL: WRITER_URL });
  const result = context.createTransaction(detailed);
  assert.equal((result as ApiFailure).error?.code, 'RECEIPT_STORAGE_ACCESS');
  assert.equal(fetches.length, 0);
  assert.equal(allFiles(drive.root).length + allFolders(drive.root).length, 0);
  assert.equal(context.readAll_('receipts').length + context.readAll_('transactions').length + context.readAll_('receipt_items').length, 0);
});

// Multi-image receipts (2-3 images): saved through the writer in attach order, all-or-nothing, editable afterwards.
const JPEG2 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 4, 5, 6]).toString('base64');
const JPEG3 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 7, 8, 9]).toString('base64');
// Its lines have no businessId either.
const detailedMulti = {
  ...photo, amount: 100, image: undefined, images: [{ base64: JPEG, mimeType: 'image/jpeg' }, { base64: JPEG2, mimeType: 'image/jpeg' }],
  receiptSummary: { paymentTotalSatang: 10000, receiptDiscountSatang: 0, receiptTaxSatang: 0, receiptTaxMode: 'none', roundingSatang: 0 },
  items: [
    { lineNo: 1, name: 'น้ำ', quantity: 1, unitPriceSatang: 5000, baseAmountSatang: 5000, discountSatang: 0, taxSatang: 0, taxMode: 'none', categoryId: 'hh_food', finalAmountSatang: 5000, source: 'ai' },
    { lineNo: 2, name: 'น้ำ', quantity: 1, unitPriceSatang: 5000, baseAmountSatang: 5000, discountSatang: 0, taxSatang: 0, taxMode: 'none', categoryId: 'hh_food', finalAmountSatang: 5000, source: 'ai' }
  ]
} as ReceiptPayload & { images: ReceiptImage[] };
const fileBytes = (file: DriveItem) => Buffer.from(file.bytes!.map((b) => b & 255)).toString('base64');

test('a member saves two images through the writer: owner-owned, in attach order, ids and urls joined in the image columns', () => {
  const { context, drive, fetches } = setup(writerOn);
  const saved = context.createTransaction(detailedMulti);
  assert.equal(saved.ok, true, JSON.stringify((saved as ApiFailure).error));
  // Both images go in one request, in attach order.
  assert.deepEqual(fetches.map((f) => [f.body.action, f.body.images]), [['create_many', [JPEG, JPEG2]]]);
  const files = allFiles(drive.root);
  assert.deepEqual(files.map(fileBytes), [JPEG, JPEG2]);
  assert.ok(files.every((file) => file.owner === OWNER && !file.trashed));
  const data = (saved as ApiSuccess<SavedTransaction>).data;
  const receipt = context.findById_('receipts', data.receiptId);
  assert.equal(receipt!.receiptFileId, files.map((f) => f.id).join(','));
  assert.equal(receipt!.receiptUrl, files.map((f) => f.getUrl()).join(','));
  assert.equal(context.findById_('transactions', data.id)!.receiptUrl, receipt!.receiptUrl);
  assert.equal(context.readAll_('receipt_items').filter((item) => item.status === 'active').length, 2);
});

test('when the second image fails, the first is trashed through the writer and no row is written; a retry saves both', () => {
  const { context, drive } = setup(writerOn);
  let creates = 0; let fail = true;
  drive.failCreate = () => ++creates === 2 && fail;
  const failed = context.createTransaction(detailedMulti);
  assert.equal(failed.ok, false);
  assert.equal((failed as ApiFailure).error.code, 'RECEIPT_STORAGE_ACCESS');
  assert.deepEqual(allFiles(drive.root).map((f) => f.trashed), [true]);
  assert.equal(context.readAll_('receipts').length + context.readAll_('transactions').length + context.readAll_('receipt_items').length, 0);
  fail = false;
  const retried = context.createTransaction(detailedMulti);
  assert.equal(retried.ok, true);
  const live = allFiles(drive.root).filter((f) => !f.trashed);
  assert.equal(live.length, 2);
  assert.equal(context.findById_('receipts', (retried as ApiSuccess<SavedTransaction>).data.receiptId)!.receiptFileId, live.map((f) => f.id).join(','));
});

test('a sheet failure after both uploads trashes both images', () => {
  const { context, drive } = setup(writerOn);
  const append = context.appendRow_;
  context.appendRow_ = (name, row) => { if (name === 'transactions') throw new Error('sheet failure'); return append(name, row); };
  assert.equal(context.createTransaction({ ...photo, image: undefined, images: detailedMulti.images }).ok, false);
  assert.deepEqual(allFiles(drive.root).map((f) => f.trashed), [true, true]);
});

function editPatch(current: { updatedAt: string } | null, receiptImages: ReceiptImagesEdit): TransactionPatch {
  const { requestId, inputMethod, image, images, aiConfidence, aiModel, ...fields } = detailedMulti;
  return { ...fields, expectedUpdatedAt: current!.updatedAt, receiptImages };
}

test('editing a saved receipt removes and adds images through the writer, keeping the order and leaving removed files in Drive', () => {
  const { context, drive, fetches } = setup(writerOn);
  const saved = (context.createTransaction(detailedMulti) as ApiSuccess<SavedTransaction>).data;
  const before = context.findById_('receipts', saved.receiptId);
  const [first, second] = before!.receiptFileId.split(',');
  const result = context.updateTransaction(saved.id, editPatch(before, { keep: [second], add: [{ base64: JPEG3, mimeType: 'image/jpeg' }] }));
  assert.equal(result.ok, true, JSON.stringify((result as ApiFailure).error));
  const after = context.findById_('receipts', saved.receiptId);
  const added = allFiles(drive.root).find((f) => fileBytes(f) === JPEG3);
  assert.equal(added!.owner, OWNER);
  assert.equal(after!.receiptFileId, [second, added!.id].join(','));
  assert.equal(drive.byId[first].trashed, false);
  assert.equal(fetches.filter((f) => f.body.action === 'trash').length, 0);
});

test('a failed image edit trashes the newly added image and keeps the saved receipt as it was', () => {
  const { context, drive } = setup(writerOn);
  const saved = (context.createTransaction(detailedMulti) as ApiSuccess<SavedTransaction>).data;
  const current = context.findById_('receipts', saved.receiptId);
  const update = context.updateRow_;
  context.updateRow_ = (name, id, fields) => { if (name === 'receipts') throw new Error('sheet failure'); return update(name, id, fields); };
  assert.equal(context.updateTransaction(saved.id, editPatch(current, { keep: current!.receiptFileId.split(','), add: [{ base64: JPEG3, mimeType: 'image/jpeg' }] })).ok, false);
  assert.equal(allFiles(drive.root).find((f) => fileBytes(f) === JPEG3)!.trashed, true);
  assert.equal(context.findById_('receipts', saved.receiptId)!.receiptFileId, current!.receiptFileId);
});

test('the writer refuses a create without businessId even when "undefined" was signed', () => {
  const { writer, drive } = setup(writerOn);
  const body = signedCreate({}, SECRET, drive.now);
  delete body.businessId;
  // The writer signs String(body.businessId), so a caller holding the secret could sign the text "undefined".
  const digest = crypto.createHash('sha256').update(body.base64 as string).digest('hex');
  body.sig = crypto.createHmac('sha256', SECRET).update(['create', body.ts, body.nonce, 'undefined', body.date, body.transactionId, digest].join('\n')).digest('base64url');
  assert.equal(post(writer, body).error, 'BAD_REQUEST');
  assert.equal(allFiles(drive.root).length, 0);
});

// The settings screen's URL field (updateReceiptWriterUrl).
function asOwner(context: ReturnType<typeof setup>['context']) {
  (context as unknown as { Session: object }).Session = { getActiveUser: () => ({ getEmail: () => OWNER }), getEffectiveUser: () => ({ getEmail: () => OWNER }) };
}

test('saving a writer URL makes the secret once; clearing it turns the writer off and keeps the secret', () => {
  const { context, props } = setup({});
  asOwner(context);
  const saved = context.updateReceiptWriterUrl({ url: ' ' + WRITER_URL + ' ' });
  assert.equal((saved as ApiSuccess<{ url: string }>).data.url, WRITER_URL);
  const secret = props.store.RECEIPT_WRITER_SECRET!;
  assert.match(secret, /^[0-9a-f]{64}$/);
  assert.ok(!JSON.stringify(saved).includes(secret));
  assert.equal(context.getAdminData().ok && (context.getAdminData() as ApiSuccess<AdminData>).data.receiptWriterUrl, WRITER_URL);
  const other = 'https://script.google.com/a/example.com/macros/s/AKfycbOther/exec';
  assert.equal(context.updateReceiptWriterUrl({ url: other }).ok, true);
  assert.equal(props.store.RECEIPT_WRITER_SECRET, secret);
  assert.equal(context.updateReceiptWriterUrl({ url: '' }).ok, true);
  assert.equal('RECEIPT_WRITER_URL' in props.store, false);
  assert.equal(props.store.RECEIPT_WRITER_SECRET, secret);
  assert.equal(context.receiptWriterConfig_(), null);
});

test('only the owner may set the writer URL, and only a web app /exec URL is accepted', () => {
  const { context, props } = setup({});
  assert.equal((context.updateReceiptWriterUrl({ url: WRITER_URL }) as ApiFailure).error.code, 'UNAUTHORIZED');
  asOwner(context);
  for (const url of ['http://script.google.com/macros/s/abc/exec', 'https://script.google.com/macros/s/abc/dev', 'https://example.com/macros/s/abc/exec', 'https://script.google.com/macros/s/abc/exec?x=1']) {
    assert.equal((context.updateReceiptWriterUrl({ url }) as ApiFailure).error.code, 'VALIDATION_ERROR', url);
  }
  assert.deepEqual(Object.keys(props.store), []);
});

// The rest of the owner's own app's writer tests: the same refusals and edits, with the images going through the writer.
test('more than three images, a non-JPEG image or images on a manual entry are refused before any upload', () => {
  const { context, fetches } = setup(writerOn);
  const four = Array(4).fill({ base64: JPEG, mimeType: 'image/jpeg' });
  assert.equal((context.createTransaction({ ...detailedMulti, images: four }) as ApiFailure).error.code, 'VALIDATION_ERROR');
  assert.equal((context.createTransaction({ ...detailedMulti, images: [{ base64: JPEG, mimeType: 'image/png' }] }) as ApiFailure).error.code, 'VALIDATION_ERROR');
  assert.equal((context.createTransaction({ ...detailedMulti, inputMethod: 'manual' }) as ApiFailure).error.code, 'VALIDATION_ERROR');
  assert.equal(fetches.length, 0);
});

test('an image edit refuses unknown or repeated ids, or more than three', () => {
  const { context, fetches } = setup(writerOn);
  const saved = (context.createTransaction(detailedMulti) as ApiSuccess<SavedTransaction>).data;
  const current = context.findById_('receipts', saved.receiptId);
  const [first, second] = current!.receiptFileId.split(',');
  const extra = { base64: JPEG3, mimeType: 'image/jpeg' };
  for (const edit of [{ keep: ['file-999-abcdefgh'], add: [] }, { keep: [first, first], add: [] }, { keep: [first, second], add: [extra, extra] }] as ReceiptImagesEdit[]) {
    assert.equal((context.updateTransaction(saved.id, editPatch(current, edit)) as ApiFailure).error?.code, 'VALIDATION_ERROR');
  }
  assert.equal(fetches.filter((f) => f.body.action === 'create_many').flatMap((f) => f.body.images as unknown as string[]).length, 2);
  assert.equal(context.findById_('receipts', saved.receiptId)!.receiptFileId, current!.receiptFileId);
});

test('removing every image keeps the receipt and its lines without a picture', () => {
  const { context, fetches } = setup(writerOn);
  const saved = (context.createTransaction(detailedMulti) as ApiSuccess<SavedTransaction>).data;
  const current = context.findById_('receipts', saved.receiptId);
  const lines = context.readAll_('receipt_items').filter((item) => item.receiptId === saved.receiptId && item.status === 'active').length;
  assert.equal(context.updateTransaction(saved.id, editPatch(current, { keep: [], add: [] })).ok, true);
  const after = context.findById_('receipts', saved.receiptId)!;
  assert.deepEqual([after.status, after.receiptFileId, after.receiptUrl], ['active', '', '']);
  assert.equal(context.readAll_('receipt_items').filter((item) => item.receiptId === saved.receiptId && item.status === 'active').length, lines);
  assert.equal(fetches.filter((f) => f.body.action === 'create_many').flatMap((f) => f.body.images as unknown as string[]).length, 2);
});

test('an older one-image record keeps its single id and url and can gain a second image', () => {
  const { context, drive } = setup(writerOn);
  const saved = (context.createTransaction({ ...detailedMulti, images: undefined, image: { base64: JPEG, mimeType: 'image/jpeg' } }) as ApiSuccess<SavedTransaction>).data;
  const current = context.findById_('receipts', saved.receiptId);
  assert.ok(!current!.receiptFileId.includes(','));
  const result = context.updateTransaction(saved.id, editPatch(current, { keep: [current!.receiptFileId], add: [{ base64: JPEG2, mimeType: 'image/jpeg' }] }));
  assert.equal(result.ok, true);
  const files = allFiles(drive.root);
  assert.ok(files.every((file) => file.owner === OWNER));
  assert.equal(context.findById_('receipts', saved.receiptId)!.receiptFileId, files.map((f) => f.id).join(','));
});

// create_many: the images of one save in one request (ported from the owner's own app, PR #133).
function signedCreateMany(images: string[], overrides: WriterRequest = {}, secret = SECRET, now = Date.now(), signedImages = images) {
  const body: WriterRequest = { action: 'create_many', ts: String(now), nonce: crypto.randomUUID(), businessId: 'household', date: '2026-09-10', transactionId: crypto.randomUUID(), images, ...overrides };
  const digests = signedImages.map((image) => crypto.createHash('sha256').update(image).digest('hex'));
  body.sig = crypto.createHmac('sha256', secret).update(['create_many', body.ts, body.nonce, body.businessId, body.date, body.transactionId, String(signedImages.length), ...digests].join('\n')).digest('base64url');
  return body;
}

test('writer create_many saves the images in order as the owner under the settings root and replies with their ids in the same order', () => {
  const { writer, drive } = setup(writerOn);
  const reply = post(writer, signedCreateMany([JPEG, JPEG2, JPEG3], {}, SECRET, drive.now));
  assert.equal(reply.ok, true);
  const files = allFiles(drive.root);
  assert.deepEqual(files.map(fileBytes), [JPEG, JPEG2, JPEG3]);
  assert.deepEqual(reply.files, files.map((f) => ({ fileId: f.id, url: f.getUrl() })));
  assert.ok(files.every((f) => f.owner === OWNER));
  assert.deepEqual(allFolders(drive.root).map((f) => f.name), ['household', '2026-09']);
});

test('writer create_many refuses changed, reordered, too many or bad images before creating any file', () => {
  const { writer, drive } = setup(writerOn);
  const now = drive.now;
  const swapped = signedCreateMany([JPEG2, JPEG], {}, SECRET, now, [JPEG, JPEG2]);
  const dropped = signedCreateMany([JPEG], {}, SECRET, now, [JPEG, JPEG2]);
  const cases = [
    [swapped, 'BAD_SIGNATURE'], [dropped, 'BAD_SIGNATURE'],
    [signedCreateMany([JPEG, JPEG2], {}, 'other-secret', now), 'BAD_SIGNATURE'],
    [signedCreateMany([JPEG, JPEG2, JPEG3, JPEG], {}, SECRET, now), 'BAD_REQUEST'],
    [signedCreateMany([], {}, SECRET, now), 'BAD_REQUEST'],
    [{ ...signedCreateMany([JPEG], {}, SECRET, now), images: [7] }, 'BAD_REQUEST'],
    [signedCreateMany([JPEG, Buffer.from([1, 2, 3, 4]).toString('base64')], {}, SECRET, now), 'NOT_JPEG'],
    [signedCreateMany([JPEG, Buffer.alloc(10 * 1024 * 1024 + 3, 0xff).toString('base64')], {}, SECRET, now), 'TOO_LARGE'],
    [signedCreateMany([JPEG], { businessId: '../root' }, SECRET, now), 'BAD_REQUEST'],
    [signedCreateMany([JPEG], { date: '2026-02-30' }, SECRET, now), 'BAD_REQUEST'],
    [signedCreateMany([JPEG], {}, SECRET, now - 6 * 60 * 1000), 'STALE']
  ] as [WriterRequest, string][];
  for (const [body, expected] of cases) assert.equal(post(writer, body).error, expected, expected);
  assert.equal(allFiles(drive.root).length, 0);
  const once = signedCreateMany([JPEG, JPEG2], {}, SECRET, now);
  assert.equal(post(writer, once).ok, true);
  assert.equal(post(writer, once).error, 'REPLAY');
  assert.equal(allFiles(drive.root).length, 2);
});

test('writer create_many trashes the files it made when a later one fails, and reports a full Drive', () => {
  const { writer, drive } = setup(writerOn);
  let creates = 0;
  drive.failCreate = () => ++creates === 3;
  assert.equal(post(writer, signedCreateMany([JPEG, JPEG2, JPEG3], {}, SECRET, drive.now)).error, 'INTERNAL');
  assert.deepEqual(allFiles(drive.root).map((f) => f.trashed), [true, true]);
  creates = 0; drive.failCreate = () => ++creates === 2;
  drive.app.getStorageUsed = () => 100;
  assert.equal(post(writer, signedCreateMany([JPEG, JPEG2], {}, SECRET, drive.now)).error, 'STORAGE_QUOTA');
  assert.deepEqual(allFiles(drive.root).map((f) => f.trashed), [true, true, true]);
});

test('the app splits images over 20 MB of base64 into more requests, in order, and trashes earlier ones when a later request fails', () => {
  const big = (n: number) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, n]), Buffer.alloc(6 * 1024 * 1024, n)]).toString('base64');
  const images = [big(1), big(2), big(3)].map((base64) => ({ base64, mimeType: 'image/jpeg' }));
  const { context, drive, fetches } = setup(writerOn);
  const saved = context.createTransaction({ ...photo, image: undefined, images } as TransactionPayload);
  assert.equal(saved.ok, true, JSON.stringify(saved));
  assert.deepEqual(fetches.map((f) => (f.body.images as unknown as string[]).length), [2, 1]);
  assert.deepEqual(allFiles(drive.root).map(fileBytes), images.map((image) => image.base64));
  assert.equal(context.findById_('transactions', saved.data.id)!.receiptFileId, allFiles(drive.root).map((f) => f.id).join(','));
  const second = setup(writerOn);
  let creates = 0; second.drive.failCreate = () => ++creates === 3;
  const failed = second.context.createTransaction({ ...photo, requestId: '123e4567-e89b-42d3-a456-426614174009', image: undefined, images } as TransactionPayload);
  assert.equal((failed as ApiFailure).error.code, 'RECEIPT_STORAGE_ACCESS');
  assert.deepEqual(allFiles(second.drive.root).map((f) => f.trashed), [true, true]);
  assert.equal(second.context.readAll_('transactions').length, 0);
});

test('an ok reply with fewer files than images is a failure: the files it names are trashed and nothing is written', () => {
  const { context, drive, writer } = setup(writerOn);
  const original = writer.doPost;
  writer.doPost = (e) => { const out = original(e); const body = JSON.parse(e.postData.contents); if (body.action !== 'create_many') return out; const reply = JSON.parse(out.text); return { text: JSON.stringify({ ok: true, files: reply.files.slice(0, 1) }) }; };
  const failed = context.createTransaction(detailedMulti) as ApiFailure;
  assert.equal(failed.error.code, 'RECEIPT_STORAGE_ACCESS');
  assert.deepEqual(allFiles(drive.root).map((f) => f.trashed), [true, false]);
  assert.equal(context.readAll_('receipts').length + context.readAll_('transactions').length, 0);
});

// OpenPockets only: the writer is a second deployment of the same project. create_many runs while the app holds the
// project's script lock (the writer uses the user lock for its nonces), and the old one-image create is still accepted.
test('create_many saves several images while the app holds the shared script lock, and the one-image create still works', () => {
  const { context, drive, writer, locks } = setup(writerOn);
  const original = writer.doPost; const heldDuringPost: boolean[] = [];
  writer.doPost = (e) => { heldDuringPost.push(locks.held.script); return original(e); };
  const saved = context.createTransaction(detailedMulti);
  assert.deepEqual(heldDuringPost, [true]);
  assert.equal(saved.ok, true, JSON.stringify((saved as ApiFailure).error));
  assert.equal(allFiles(drive.root).length, 2);
  assert.equal(locks.held.script, false);
  writer.doPost = original;
  const single = post(writer, signedCreate({}, SECRET, drive.now));
  assert.equal(single.ok, true);
  assert.equal(typeof single.fileId, 'string');
  assert.equal(single.files, undefined);
  assert.equal(allFiles(drive.root).length, 3);
});
