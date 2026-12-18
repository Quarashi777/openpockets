// The spreadsheet that holds the app's data (findDataSpreadsheet_). Without one, a bound install falls back to its bound
// spreadsheet as before the split (requireSetup_ checks it has the sheets); a standalone project (the hosted app) gets
// SETUP_REQUIRED, which the client shows as the welcome screen. Opened once per execution.
let dataSpreadsheetCache_: GoogleAppsScript.Spreadsheet.Spreadsheet | null = null;
function dataSpreadsheet_(): GoogleAppsScript.Spreadsheet.Spreadsheet {
  if (dataSpreadsheetCache_) return dataSpreadsheetCache_;
  const found = findDataSpreadsheet_() || boundSpreadsheet_();
  if (!found) throw appError_('SETUP_REQUIRED', 'ยังไม่ได้ตั้งค่าระบบ กรุณาให้เจ้าของรัน setupOpenPockets ในตัวแก้ไข Apps Script ก่อน');
  dataSpreadsheetCache_ = found;
  return found;
}

// The signed-in user's data, in this order (docs/design/hosted-app.md 4): the DATA_SPREADSHEET_ID user property; a bound
// spreadsheet that holds the app's sheets (an install from before the split); the newest "OpenPockets data" the user owns
// in Drive and is an active owner of, which is then remembered. null when there is none. Script Properties are never read,
// and a spreadsheet owned by someone else is never connected here (only the M6 confirmation screen does that).
// A stored id is forgotten only when the spreadsheet is gone for this user (deleted, trashed or unshared); any other
// failure to open it is DATA_TEMPORARY, so a passing error does not lose the user's data.
function findDataSpreadsheet_(): GoogleAppsScript.Spreadsheet.Spreadsheet | null {
  const properties = PropertiesService.getUserProperties();
  const id = String(properties.getProperty('DATA_SPREADSHEET_ID') || '').trim();
  if (id) {
    try {
      return SpreadsheetApp.openById(id);
    } catch (error) {
      if (!dataSpreadsheetGone_(id)) throw appError_('DATA_TEMPORARY', 'เปิดข้อมูลไม่ได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง');
      properties.deleteProperty('DATA_SPREADSHEET_ID');
    }
  }
  const bound = boundSpreadsheet_();
  if (bound && hasAppSheets_(bound)) return bound;
  const own = ownDataSpreadsheets_();
  if (!own.length) return null;
  properties.setProperty('DATA_SPREADSHEET_ID', own[0].getId());
  return own[0];
}

// Any of the app's main sheets: a spreadsheet the app has already used (SheetRepo does not depend on Config's SHEET_SCHEMAS).
function hasAppSheets_(spreadsheet: GoogleAppsScript.Spreadsheet.Spreadsheet): boolean {
  return ['users', 'settings', 'transactions', 'businesses', 'categories'].some((name) => !!spreadsheet.getSheetByName(name));
}

// The stored data is gone for this user only when Drive says so plainly: the file is in the trash, or Drive answers for
// the user's own Drive (its root) but refuses this file (deleted, or no longer shared with them). The refusal is not
// judged by its text, which follows the account's language. When Drive itself does not answer, the failure is passing
// and the id is kept (the screen offers to try again).
function dataSpreadsheetGone_(id: string): boolean {
  try {
    return DriveApp.getFileById(id).isTrashed();
  } catch (error) {
    try { DriveApp.getRootFolder().getId(); } catch (driveError) { return false; }
    return true;
  }
}

function signedInEmail_(): string {
  return String(Session.getActiveUser().getEmail() || '').trim().toLowerCase();
}

// A household the signed-in user may connect to: an "OpenPockets data" spreadsheet in their Drive (their own, or one shared
// with them) whose users sheet has them as an active user; for their own ones, as an active owner (docs/design/hosted-app.md 4).
interface HouseholdCandidate_ { spreadsheet: GoogleAppsScript.Spreadsheet.Spreadsheet; id: string; ownerEmail: string; createdAt: string; mine: boolean; updated: number }

// The candidates, the user's own first, then newest first. A spreadsheet that cannot be read is no candidate.
function householdCandidates_(): HouseholdCandidate_[] {
  const email = signedInEmail_();
  const found: HouseholdCandidate_[] = [];
  if (!email) return found;
  const files = DriveApp.getFilesByName(DATA_SPREADSHEET_NAME_);
  while (files.hasNext()) {
    const file = files.next();
    try {
      if (file.isTrashed() || file.getMimeType() !== MimeType.GOOGLE_SHEETS) continue;
      const owner = file.getOwner();
      const ownerEmail = owner ? String(owner.getEmail() || '').trim().toLowerCase() : '';
      const mine = ownerEmail === email;
      const spreadsheet = SpreadsheetApp.openById(file.getId());
      if (!isActiveUserOf_(spreadsheet, email, mine ? 'owner' : '')) continue;
      const created = file.getDateCreated ? file.getDateCreated() : null;
      found.push({ spreadsheet: spreadsheet, id: file.getId(), ownerEmail: ownerEmail, createdAt: created ? created.toISOString().slice(0, 10) : '', mine: mine, updated: Number(file.getLastUpdated ? file.getLastUpdated().getTime() : 0) || 0 });
    } catch (error) { /* unreadable: not a candidate */ }
  }
  found.sort((left, right) => Number(right.mine) - Number(left.mine) || right.updated - left.updated);
  return found;
}

function ownDataSpreadsheets_(): GoogleAppsScript.Spreadsheet.Spreadsheet[] {
  return householdCandidates_().filter((item) => item.mine).map((item) => item.spreadsheet);
}

// Whether email is an active user of the spreadsheet's users sheet, with that role when role is given.
function isActiveUserOf_(spreadsheet: GoogleAppsScript.Spreadsheet.Spreadsheet, email: string, role: string): boolean {
  const users = spreadsheet.getSheetByName('users');
  if (!users || users.getLastRow() < 2) return false;
  const values = users.getRange(1, 1, users.getLastRow(), users.getLastColumn()).getValues();
  const headers = values[0].map(String);
  const at = (name: string) => headers.indexOf(name);
  return values.slice(1).some((row) => String(row[at('email')]).trim().toLowerCase() === email && (!role || String(row[at('role')]) === role) && isTrue_(row[at('active')]));
}

// The container of a bound script, or null in a standalone project (the hosted app).
function boundSpreadsheet_(): GoogleAppsScript.Spreadsheet.Spreadsheet | null {
  try { return SpreadsheetApp.getActiveSpreadsheet(); } catch (error) { return null; }
}

function snakeToCamel_(value: string): string {
  return value.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase());
}

function camelToSnake_(value: string): string {
  return value.replace(/[A-Z]/g, (letter) => '_' + letter.toLowerCase());
}

function getSheetData_(sheetName: string): SheetData {
  const sheet = dataSpreadsheet_().getSheetByName(sheetName);
  if (!sheet) throw new Error('Sheet not found: ' + sheetName);
  const lastRow = sheet.getLastRow();
  const lastColumn = sheet.getLastColumn();
  const values = lastRow && lastColumn ? sheet.getRange(1, 1, lastRow, lastColumn).getValues() : [[]];
  const headers = (values[0] || []).map(String);
  if (!headers[0]) throw new Error('Sheet has no headers: ' + sheetName);
  return { sheet: sheet, headers: headers, rows: values.slice(1) };
}

// Only the header row, for writes and schema checks that do not need the rows (reading a whole sheet took about 1 s).
function getSheetHeaders_(sheetName: string): { sheet: GoogleAppsScript.Spreadsheet.Sheet; headers: string[] } {
  const sheet = dataSpreadsheet_().getSheetByName(sheetName);
  if (!sheet) throw new Error('Sheet not found: ' + sheetName);
  const lastColumn = sheet.getLastColumn();
  const headers = (sheet.getLastRow() && lastColumn ? sheet.getRange(1, 1, 1, lastColumn).getValues()[0] : []).map(String);
  if (!headers[0]) throw new Error('Sheet has no headers: ' + sheetName);
  return { sheet: sheet, headers: headers };
}

function rowToObject_<T = Record<string, CellValue>>(headers: string[], row: readonly unknown[]): T {
  return headers.reduce((result: Record<string, unknown>, header, index) => {
    result[snakeToCamel_(header)] = row[index] === undefined ? '' : row[index];
    return result;
  }, {}) as T;
}

function dashboardReadError_(): AppError {
  return appError_('DATA_READ_FAILED', 'เกิดข้อผิดพลาด กรุณาลองใหม่');
}

function batchGetValues_(spreadsheetId: string, ranges: string[]): GoogleAppsScript.Sheets.Schema.ValueRange[] {
  try {
    if (typeof Sheets === 'undefined' || !Sheets.Spreadsheets || !Sheets.Spreadsheets.Values) throw new Error('Sheets unavailable');
    const response = Sheets.Spreadsheets.Values.batchGet(spreadsheetId, {
      ranges: ranges,
      majorDimension: 'ROWS',
      valueRenderOption: 'UNFORMATTED_VALUE',
      dateTimeRenderOption: 'FORMATTED_STRING'
    });
    if (!response || !Array.isArray(response.valueRanges)) throw new Error('Missing valueRanges');
    return response.valueRanges;
  } catch (error) {
    if (error && (error as AppError).code === 'DATA_READ_FAILED') throw error;
    throw dashboardReadError_();
  }
}

const DASHBOARD_BATCH_RANGES_: Record<string, string> = {
  users: "'users'!A1:E", businesses: "'businesses'!A1:G", categories: "'categories'!A1:H",
  receipts: "'receipts'!A1:AA", transactions: "'transactions'!A1:AF", receipt_items: "'receipt_items'!A1:X", settings: "'settings'!A1:B", savings: "'savings'!A1:U"
};

function dashboardRequiredHeaders_(sheetName: string): string[] {
  const required: Record<string, string[]> = {
    users: ['email', 'display_name', 'role', 'active'],
    businesses: ['id', 'name_th', 'active', 'sort_order'],
    categories: ['id', 'business_id', 'type', 'name_th', 'active'],
    receipts: ['id', 'status', 'commit_state'],
    transactions: ['id', 'business_id', 'type', 'date', 'amount', 'category_id', 'vendor', 'created_at', 'status', 'commit_state', 'has_line_items', 'receipt_url', 'receipt_id'],
    receipt_items: ['id', 'transaction_id', 'category_id', 'allocated_amount_satang', 'status', 'receipt_id', 'business_id'],
    settings: ['key', 'value'],
    savings: ['id', 'business_id', 'kind', 'date', 'amount_satang', 'status']
  };
  return required[sheetName] || [];
}

function readDashboardBatch_(sheetNames: SheetName[], authorize?: (users: UserRow[]) => AppUser): DashboardContext {
  if (authorize) requireSetup_();
  const valueRanges = batchGetValues_(dataSpreadsheet_().getId(), sheetNames.map((name) => DASHBOARD_BATCH_RANGES_[name]));
  if (valueRanges.length !== sheetNames.length) throw dashboardReadError_();
  // Keyed by the camelCase sheet name (receipt_items -> receiptItems); only the sheets asked for are present.
  return sheetNames.reduce((result: Partial<DashboardContext> & Record<string, unknown>, name, index) => {
    result[snakeToCamel_(name)] = normalizeBatchRows_(name, valueRanges[index], dashboardRequiredHeaders_(name));
    if (name === 'users' && authorize) result.user = authorize(result.users as UserRow[]);
    return result;
  }, {}) as DashboardContext;
}

// One batchGet reads users and the data sheets together. The caller is authorised straight after the users range is
// normalised, so an unauthorised caller gets UNAUTHORIZED and nothing read from the other sheets is returned or parsed.
function readDashboardContext_(): DashboardContext {
  return readDashboardBatch_(['users', 'businesses', 'categories', 'receipts', 'transactions', 'receipt_items'], requireUser_);
}

function normalizeBatchRows_(sheetName: string, valueRange: GoogleAppsScript.Sheets.Schema.ValueRange | undefined, requiredHeaders: string[]): Record<string, CellValue>[] {
  const values = valueRange && valueRange.values;
  const range = valueRange && String(valueRange.range || '').match(/^'?([a-z_]+)'?!A1:[A-Z]+\d*$/);
  if (!range || range[1] !== sheetName || (valueRange.majorDimension && valueRange.majorDimension !== 'ROWS') ||
      !Array.isArray(values) || !values.length || values.some((row) => !Array.isArray(row) || row.some((cell) =>
        !['string', 'number', 'boolean'].includes(typeof cell) || (typeof cell === 'number' && !Number.isFinite(cell))))) throw dashboardReadError_();
  const headers = values[0];
  if (!headers.length || headers.some((header) => typeof header !== 'string' || !/^[a-z][a-z0-9_]*$/.test(header)) ||
      new Set(headers).size !== headers.length || (requiredHeaders || []).some((header) => headers.indexOf(header) < 0)) throw dashboardReadError_();
  return values.slice(1).filter((row) => row.some((value) => value !== ''))
    .map((row) => rowToObject_(headers, headers.map((_, index) => row[index] === undefined ? '' : row[index])));
}

function validateObjectKeys_(headers: string[], object: object): void {
  Object.keys(object).forEach((key) => {
    if (headers.indexOf(camelToSnake_(key)) === -1) throw new Error('Unknown column: ' + key);
  });
}

// Sheets turns text such as "7-11" into a date on write; a Date in a response makes google.script.run return null.
function textForDateCells_(data: SheetData): CellValue[][] {
  const isDate = (value: unknown): value is Date => Object.prototype.toString.call(value) === '[object Date]';
  if (!data.rows.some((row) => row.some(isDate))) return data.rows as CellValue[][];
  const display = data.sheet.getRange(2, 1, data.rows.length, data.headers.length).getDisplayValues();
  return data.rows.map((row, rowIndex) => row.map((value, columnIndex) => (isDate(value) ? display[rowIndex][columnIndex] : value)));
}

// Rows read in one batchGet for the save that is running; a write to a sheet drops its rows, so the next read sees the write.
let saveReads_: Partial<Record<SheetName, Record<string, CellValue>[]>> | null = null;
let saveReadsDepth_ = 0;

// Reads the sheets in one batchGet for operation, instead of one read per readAll_ (about 1 s each). A nested call reads its
// sheets again and drops what the outer call read, so nothing read before the lock is used inside it. If the batchGet
// fails the sheets are read one by one as before.
function withBatchReads_<T>(sheetNames: SheetName[], operation: () => T): T {
  let rows: Record<string, CellValue>[][] | null = null;
  try {
    const valueRanges = batchGetValues_(dataSpreadsheet_().getId(), sheetNames.map((name) => DASHBOARD_BATCH_RANGES_[name]));
    if (valueRanges.length === sheetNames.length) rows = sheetNames.map((name, index) => normalizeBatchRows_(name, valueRanges[index], []));
  } catch (error) { rows = null; }
  saveReads_ = {};
  sheetNames.forEach((name, index) => { if (rows) saveReads_![name] = rows[index]; else delete saveReads_![name]; });
  saveReadsDepth_ += 1;
  try { return operation(); } finally {
    saveReadsDepth_ -= 1;
    if (!saveReadsDepth_) saveReads_ = null;
  }
}

function forgetSaveReads_(sheetName: SheetName): void {
  if (saveReads_) delete saveReads_[sheetName];
}

function readAll_<K extends SheetName>(sheetName: K): SheetRowMap[K][] {
  const saved = saveReads_ && saveReads_[sheetName];
  if (saved) return saved.map((row) => Object.assign({}, row)) as unknown as SheetRowMap[K][];
  const data = getSheetData_(sheetName);
  return textForDateCells_(data).filter((row) => row.some((value) => value !== '')).map((row) => rowToObject_<SheetRowMap[K]>(data.headers, row));
}

// Format text cells as plain text before writing: Sheets would otherwise turn "7-11" into a date and "0012" into 12.
function setRowValuesAsText_(sheet: GoogleAppsScript.Spreadsheet.Sheet, rowNumber: number, row: unknown[]): void {
  setRowsValuesAsText_(sheet, rowNumber, [row]);
}

// The same formats and values as setRowValuesAsText_ row by row, written to consecutive rows in one call each.
function setRowsValuesAsText_(sheet: GoogleAppsScript.Spreadsheet.Sheet, rowNumber: number, rows: unknown[][]): void {
  const range = sheet.getRange(rowNumber, 1, rows.length, rows[0].length);
  const formats = range.getNumberFormats();
  range.setNumberFormats(rows.map((row, rowIndex) => row.map((value, index) => {
    if (typeof value === 'string') return value === '' ? formats[rowIndex][index] : '@';
    return formats[rowIndex][index] === '@' ? 'General' : formats[rowIndex][index];
  })));
  range.setValues(rows);
}

function appendRow_<K extends SheetName, T extends RowPatch<SheetRowMap[K]>>(sheetName: K, object: T): T {
  return appendRows_(sheetName, [object])[0];
}

// Appends the rows below the last row with one read of the sheet and one write, as appendRow_ would one by one.
function appendRows_<K extends SheetName, T extends RowPatch<SheetRowMap[K]>>(sheetName: K, objects: T[]): T[] {
  if (!objects.length) return objects;
  forgetSaveReads_(sheetName);
  const data = getSheetHeaders_(sheetName);
  objects.forEach((object) => validateObjectKeys_(data.headers, object));
  const rows = objects.map((object) => data.headers.map((header) => {
    const key = snakeToCamel_(header);
    return Object.prototype.hasOwnProperty.call(object, key) ? (object as Record<string, unknown>)[key] : '';
  }));
  const rowNumber = data.sheet.getLastRow() + 1;
  setRowsValuesAsText_(data.sheet, rowNumber, rows);
  const dateIndex = data.headers.indexOf('date');
  if (dateIndex >= 0) data.sheet.getRange(rowNumber, dateIndex + 1, rows.length, 1).setNumberFormat('@');
  return objects;
}

function updateRow_<K extends SheetName>(sheetName: K, id: unknown, patch: RowPatch<SheetRowMap[K]>): SheetRowMap[K] {
  return updateRows_(sheetName, [{ id: id, patch: patch }])[0];
}

// Updates several rows as updateRow_ would one by one; each row is still written on its own. Only the header row, the id
// column and the rows from the first to the last one updated are read, not the whole sheet.
function updateRows_<K extends SheetName>(sheetName: K, updates: { id: unknown; patch: RowPatch<SheetRowMap[K]> }[]): SheetRowMap[K][] {
  if (!updates.length) return [];
  forgetSaveReads_(sheetName);
  const data = getSheetHeaders_(sheetName);
  const lastRow = data.sheet.getLastRow();
  const ids = lastRow > 1 ? data.sheet.getRange(2, 1, lastRow - 1, 1).getValues().map((row) => String(row[0])) : [];
  const indexes = updates.map((update) => ids.indexOf(String(update.id)));
  const found = indexes.filter((index) => index >= 0);
  const first = found.length ? Math.min.apply(null, found) : 0;
  const block = found.length ? data.sheet.getRange(first + 2, 1, Math.max.apply(null, found) - first + 1, data.headers.length).getValues() as RawCell[][] : [];
  const dateIndex = data.headers.indexOf('date');
  return updates.map((update, updateIndex) => {
    validateObjectKeys_(data.headers, update.patch);
    const rowIndex = indexes[updateIndex];
    if (rowIndex < 0) throw new Error('Row not found: ' + update.id);
    const row: unknown[] = block[rowIndex - first].slice();
    Object.keys(update.patch).forEach((key) => { row[data.headers.indexOf(camelToSnake_(key))] = (update.patch as Record<string, unknown>)[key]; });
    setRowValuesAsText_(data.sheet, rowIndex + 2, row);
    if (dateIndex >= 0) data.sheet.getRange(rowIndex + 2, dateIndex + 1).setNumberFormat('@');
    // A later update of the same row starts from this one, as a fresh read would.
    block[rowIndex - first] = row as RawCell[];
    return rowToObject_<SheetRowMap[K]>(data.headers, row);
  });
}

function findById_<K extends SheetName>(sheetName: K, id: unknown): SheetRowMap[K] | null {
  const data = getSheetData_(sheetName);
  const row = textForDateCells_(data).find((candidate) => String(candidate[0]) === String(id));
  return row ? rowToObject_<SheetRowMap[K]>(data.headers, row) : null;
}
