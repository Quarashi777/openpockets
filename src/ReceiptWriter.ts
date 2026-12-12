// Receipt writer: the same project deployed a second time as a web app that runs as the owner and is open to anyone
// (docs/08, docs/21). The app's server code posts signed requests here so receipt images and their folders are created
// in the owner's Drive. It can only create JPEGs (one, or up to three in one request) under <receipts root>/<businessId>/<yyyy-MM>
// and trash a file it created minutes ago. The secret is RECEIPT_WRITER_SECRET in Script Properties, shared with the app (same project).
// Ported from the owner's own app (unified-finance-dashboard receipt-writer); the checks are unchanged.

const WRITER_MAX_SKEW_MS_ = 5 * 60 * 1000;
const WRITER_NONCE_TTL_MS_ = 10 * 60 * 1000;
const WRITER_TRASH_WINDOW_MS_ = 15 * 60 * 1000;
const WRITER_MAX_IMAGE_BYTES_ = 10 * 1024 * 1024;
const WRITER_NONCE_PREFIX_ = 'nonce_';
// create_many: at most this many images, and at most this much base64 in one request (the app splits above it).
const WRITER_MAX_IMAGES_ = 3;
const WRITER_MAX_BATCH_BASE64_ = 20 * 1024 * 1024;

function writerProp_(key: string): string {
  const value = PropertiesService.getScriptProperties().getProperty(key);
  if (!value) throw new Error('Missing script property ' + key);
  return value;
}

// The receipts root is the app's settings.drive_root_folder_id: the writer runs in the same project as the owner.
function writerRootId_(): string {
  const value = (readAll_('settings').find((item) => item.key === 'drive_root_folder_id') || {} as Partial<SettingRow>).value;
  if (!value) throw new Error('Missing receipts root folder');
  return String(value);
}

function writerReply_(body: WriterReply): GoogleAppsScript.Content.TextOutput {
  return ContentService.createTextOutput(JSON.stringify(body)).setMimeType(ContentService.MimeType.JSON);
}

function writerHex_(bytes: number[]): string {
  return bytes.map((b) => ((b + 256) % 256).toString(16).padStart(2, '0')).join('');
}

// Same canonical form as receiptWriterSign_ (src/ReceiptService.ts).
function writerSign_(fields: string[], secret: string): string {
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(fields.join('\n'), secret));
}

function writerSafeEqual_(a: string | undefined, b: string | undefined): boolean {
  a = String(a || ''); b = String(b || '');
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

function writerValidDate_(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parts = value.split('-').map(Number);
  const date = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  return date.getUTCFullYear() === parts[0] && date.getUTCMonth() === parts[1] - 1 && date.getUTCDate() === parts[2];
}

// Records the nonce in Script Properties under a lock, so a nonce is accepted once; entries older than the TTL are pruned.
// Not the script lock: the writer is a deployment of the same project, and the app holds the project's script lock while it
// posts here (createTransaction, updateTransaction), so waiting on it would always time out. The user lock is separate from
// it, and every writer execution runs as the owner.
function writerUseNonce_(nonce: string, now: number): boolean {
  const lock = LockService.getUserLock();
  lock.waitLock(10000);
  try {
    const store = PropertiesService.getScriptProperties();
    const all = store.getProperties();
    Object.keys(all).forEach((key) => {
      if (key.indexOf(WRITER_NONCE_PREFIX_) === 0 && now - Number(all[key]) > WRITER_NONCE_TTL_MS_) store.deleteProperty(key);
    });
    if (all[WRITER_NONCE_PREFIX_ + nonce] && now - Number(all[WRITER_NONCE_PREFIX_ + nonce]) <= WRITER_NONCE_TTL_MS_) return false;
    store.setProperty(WRITER_NONCE_PREFIX_ + nonce, String(now));
    return true;
  } finally {
    lock.releaseLock();
  }
}

// Uses a same-named folder only when the owner owns it; a member-owned one is left alone (docs/08: moving older images).
function writerFolder_(parent: GoogleAppsScript.Drive.Folder, name: string): GoogleAppsScript.Drive.Folder {
  const me = Session.getEffectiveUser().getEmail();
  const matches = parent.getFoldersByName(name);
  while (matches.hasNext()) {
    const folder = matches.next();
    const owner = folder.getOwner();
    if (owner && owner.getEmail() === me) return folder;
  }
  return parent.createFolder(name);
}

function writerIsUnderRoot_(file: GoogleAppsScript.Drive.File, rootId: string): boolean {
  let level: (GoogleAppsScript.Drive.File | GoogleAppsScript.Drive.Folder)[] = [file];
  for (let depth = 0; depth < 3; depth++) {
    const parents: GoogleAppsScript.Drive.Folder[] = [];
    level.forEach((item) => { const it = item.getParents(); while (it.hasNext()) parents.push(it.next()); });
    if (parents.some((folder) => folder.getId() === rootId)) return true;
    level = parents;
  }
  return false;
}

function writerTargetValid_(body: WriterRequest): boolean {
  // Types first: String(undefined) is "undefined", which would pass the businessId pattern.
  if (typeof body.businessId !== 'string' || typeof body.date !== 'string' || typeof body.transactionId !== 'string') return false;
  return /^[a-z0-9_]{1,64}$/.test(body.businessId) && writerValidDate_(body.date) && /^[0-9a-f-]{36}$/.test(body.transactionId);
}

// The decoded JPEG bytes, or the error kind for an image the writer does not accept.
function writerJpeg_(base64: unknown): number[] | string {
  if (typeof base64 !== 'string' || base64.length > Math.ceil(WRITER_MAX_IMAGE_BYTES_ / 3) * 4) return 'TOO_LARGE';
  const bytes = Utilities.base64Decode(base64);
  if (bytes.length > WRITER_MAX_IMAGE_BYTES_) return 'TOO_LARGE';
  if (bytes.length < 3 || (bytes[0] & 255) !== 0xff || (bytes[1] & 255) !== 0xd8 || (bytes[2] & 255) !== 0xff) return 'NOT_JPEG';
  return bytes;
}

// Creates the files in order in <root>/<businessId>/<yyyy-MM>. If one cannot be created, the ones made by this request
// are trashed, so a failed request leaves no file behind.
function writerCreateFiles_(body: WriterRequest, images: number[][]): WriterReply {
  const root = DriveApp.getFolderById(writerRootId_());
  const month = writerFolder_(writerFolder_(root, body.businessId!), body.date!.slice(0, 7));
  const name = body.date + '_' + body.transactionId + '.jpg';
  const files: GoogleAppsScript.Drive.File[] = [];
  try {
    images.forEach((bytes) => files.push(month.createFile(Utilities.newBlob(bytes, 'image/jpeg', name))));
  } catch (error) {
    files.forEach((file) => { try { file.setTrashed(true); } catch (trashError) { console.error('Receipt writer could not trash a partial file'); } });
    const limit = Number(DriveApp.getStorageLimit()); const used = Number(DriveApp.getStorageUsed());
    if (limit > 0 && used >= limit * 0.999) return { ok: false, error: 'STORAGE_QUOTA' };
    throw error;
  }
  return { ok: true, files: files.map((file) => ({ fileId: file.getId(), url: file.getUrl() })) };
}

function writerCreate_(body: WriterRequest): WriterReply {
  if (!writerTargetValid_(body)) return { ok: false, error: 'BAD_REQUEST' };
  const bytes = writerJpeg_(body.base64);
  if (typeof bytes === 'string') return { ok: false, error: bytes };
  const reply = writerCreateFiles_(body, [bytes]);
  return reply.ok ? { ok: true, fileId: reply.files![0].fileId, url: reply.files![0].url } : reply;
}

// Every image is checked before any file is created.
function writerCreateMany_(body: WriterRequest): WriterReply {
  if (!writerTargetValid_(body)) return { ok: false, error: 'BAD_REQUEST' };
  const images = body.images as unknown[];
  if (images.reduce((total: number, image) => total + String(image).length, 0) > WRITER_MAX_BATCH_BASE64_) return { ok: false, error: 'TOO_LARGE' };
  const decoded: number[][] = [];
  for (let i = 0; i < images.length; i++) {
    const bytes = writerJpeg_(images[i]);
    if (typeof bytes === 'string') return { ok: false, error: bytes };
    decoded.push(bytes);
  }
  return writerCreateFiles_(body, decoded);
}

function writerTrash_(body: WriterRequest, now: number): WriterReply {
  if (typeof body.fileId !== 'string' || !/^[\w-]{10,100}$/.test(body.fileId)) return { ok: false, error: 'BAD_REQUEST' };
  const rootId = writerRootId_();
  let file: GoogleAppsScript.Drive.File;
  try { file = DriveApp.getFileById(body.fileId); } catch (error) { return { ok: false, error: 'NOT_FOUND' }; }
  const me = Session.getEffectiveUser().getEmail();
  const owner = file.getOwner();
  if (!owner || owner.getEmail() !== me || now - file.getDateCreated().getTime() > WRITER_TRASH_WINDOW_MS_ ||
      file.getMimeType() !== 'image/jpeg' || !writerIsUnderRoot_(file, rootId)) return { ok: false, error: 'NOT_ALLOWED' };
  file.setTrashed(true);
  return { ok: true };
}

// Entry point of the writer deployment. Every reply carries only a result kind; exception text, ids of folders and the
// secret never leave this function. Without RECEIPT_WRITER_SECRET nothing is accepted (writerProp_ throws: INTERNAL).
function doPost(e: GoogleAppsScript.Events.DoPost): GoogleAppsScript.Content.TextOutput {
  try {
    const now = Date.now();
    const body: WriterRequest = JSON.parse(e && e.postData && e.postData.contents || '{}');
    const ts = Number(body.ts);
    if (!ts || Math.abs(now - ts) > WRITER_MAX_SKEW_MS_) return writerReply_({ ok: false, error: 'STALE' });
    if (!/^[0-9a-f-]{36}$/.test(String(body.nonce))) return writerReply_({ ok: false, error: 'BAD_REQUEST' });
    let fields: string[];
    if (body.action === 'create') {
      if (typeof body.base64 !== 'string') return writerReply_({ ok: false, error: 'BAD_REQUEST' });
      fields = ['create', String(body.ts), body.nonce!, String(body.businessId), String(body.date), String(body.transactionId),
        writerHex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, body.base64))];
    } else if (body.action === 'create_many') {
      // The count and every image's digest are signed, in order, so images cannot be dropped, added or reordered.
      if (!Array.isArray(body.images) || !body.images.length || body.images.length > WRITER_MAX_IMAGES_ ||
          body.images.some((image) => typeof image !== 'string')) return writerReply_({ ok: false, error: 'BAD_REQUEST' });
      fields = ['create_many', String(body.ts), body.nonce!, String(body.businessId), String(body.date), String(body.transactionId), String(body.images.length)]
        .concat(body.images.map((image) => writerHex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, image as string))));
    } else if (body.action === 'trash') {
      fields = ['trash', String(body.ts), body.nonce!, String(body.fileId)];
    } else {
      return writerReply_({ ok: false, error: 'BAD_REQUEST' });
    }
    if (!writerSafeEqual_(body.sig, writerSign_(fields, writerProp_('RECEIPT_WRITER_SECRET')))) return writerReply_({ ok: false, error: 'BAD_SIGNATURE' });
    if (!writerUseNonce_(body.nonce!, now)) return writerReply_({ ok: false, error: 'REPLAY' });
    return writerReply_(body.action === 'create' ? writerCreate_(body) : body.action === 'create_many' ? writerCreateMany_(body) : writerTrash_(body, now));
  } catch (error) {
    console.error('Receipt writer failed: ' + String(error && (error as Error).name || 'Error'));
    return writerReply_({ ok: false, error: 'INTERNAL' });
  }
}
