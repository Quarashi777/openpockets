// The spreadsheet that holds the app's data. In the split layout the DATA_SPREADSHEET_ID script property names a separate
// data spreadsheet shared with members, and the bound spreadsheet (holding the code) is not shared. Without the property
// the bound spreadsheet is used as before. Opened once per execution.
let dataSpreadsheetCache_: GoogleAppsScript.Spreadsheet.Spreadsheet | null = null;
function dataSpreadsheet_(): GoogleAppsScript.Spreadsheet.Spreadsheet {
  if (dataSpreadsheetCache_) return dataSpreadsheetCache_;
  const id = String(PropertiesService.getScriptProperties().getProperty('DATA_SPREADSHEET_ID') || '').trim();
  dataSpreadsheetCache_ = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
  return dataSpreadsheetCache_;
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
  receipts: "'receipts'!A1:AA", transactions: "'transactions'!A1:AF", receipt_items: "'receipt_items'!A1:X", settings: "'settings'!A1:B"
};

function dashboardRequiredHeaders_(sheetName: string): string[] {
  const required: Record<string, string[]> = {
    users: ['email', 'display_name', 'role', 'active'],
    businesses: ['id', 'name_th', 'active', 'sort_order'],
    categories: ['id', 'business_id', 'type', 'name_th', 'active'],
    receipts: ['id', 'status', 'commit_state'],
    transactions: ['id', 'business_id', 'type', 'date', 'amount', 'category_id', 'vendor', 'created_at', 'status', 'commit_state', 'has_line_items', 'receipt_url', 'receipt_id'],
    receipt_items: ['id', 'transaction_id', 'category_id', 'allocated_amount_satang', 'status', 'receipt_id', 'business_id'],
    settings: ['key', 'value']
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

function readAll_<K extends SheetName>(sheetName: K): SheetRowMap[K][] {
  const data = getSheetData_(sheetName);
  return textForDateCells_(data).filter((row) => row.some((value) => value !== '')).map((row) => rowToObject_<SheetRowMap[K]>(data.headers, row));
}

// Format text cells as plain text before writing: Sheets would otherwise turn "7-11" into a date and "0012" into 12.
function setRowValuesAsText_(sheet: GoogleAppsScript.Spreadsheet.Sheet, rowNumber: number, row: unknown[]): void {
  const range = sheet.getRange(rowNumber, 1, 1, row.length);
  const formats = range.getNumberFormats()[0];
  range.setNumberFormats([row.map((value, index) => {
    if (typeof value === 'string') return value === '' ? formats[index] : '@';
    return formats[index] === '@' ? 'General' : formats[index];
  })]);
  range.setValues([row]);
}

function appendRow_<K extends SheetName, T extends RowPatch<SheetRowMap[K]>>(sheetName: K, object: T): T {
  const data = getSheetData_(sheetName);
  validateObjectKeys_(data.headers, object);
  const row = data.headers.map((header) => {
    const key = snakeToCamel_(header);
    return Object.prototype.hasOwnProperty.call(object, key) ? (object as Record<string, unknown>)[key] : '';
  });
  const rowNumber = data.sheet.getLastRow() + 1;
  setRowValuesAsText_(data.sheet, rowNumber, row);
  const dateIndex = data.headers.indexOf('date');
  if (dateIndex >= 0) data.sheet.getRange(rowNumber, dateIndex + 1).setNumberFormat('@');
  return object;
}

function updateRow_<K extends SheetName>(sheetName: K, id: unknown, patch: RowPatch<SheetRowMap[K]>): SheetRowMap[K] {
  const data = getSheetData_(sheetName);
  validateObjectKeys_(data.headers, patch);
  const rowIndex = data.rows.findIndex((row) => String(row[0]) === String(id));
  if (rowIndex < 0) throw new Error('Row not found: ' + id);
  const row: unknown[] = data.rows[rowIndex].slice();
  Object.keys(patch).forEach((key) => { row[data.headers.indexOf(camelToSnake_(key))] = (patch as Record<string, unknown>)[key]; });
  setRowValuesAsText_(data.sheet, rowIndex + 2, row);
  const dateIndex = data.headers.indexOf('date');
  if (dateIndex >= 0) data.sheet.getRange(rowIndex + 2, dateIndex + 1).setNumberFormat('@');
  return rowToObject_<SheetRowMap[K]>(data.headers, row);
}

function findById_<K extends SheetName>(sheetName: K, id: unknown): SheetRowMap[K] | null {
  const data = getSheetData_(sheetName);
  const row = textForDateCells_(data).find((candidate) => String(candidate[0]) === String(id));
  return row ? rowToObject_<SheetRowMap[K]>(data.headers, row) : null;
}
