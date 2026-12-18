/** A Date that Sheets parsed from typed text; displayText is the text as typed. */
export interface DisplayDate extends Date {
  displayText?: string;
}

/** A cell as the fake stores it: Sheets turns some typed text into dates and numbers (autoParse). */
export type SheetCell = CellValue | DisplayDate | null | undefined;

// Sheets parses typed text in cells that are not formatted as plain text: "7-11" and "1/2" become dates, "0012" becomes 12.
function autoParse(value: SheetCell): SheetCell {
  if (typeof value !== 'string') return value;
  let date: DisplayDate | null = null;
  let match = value.match(/^(\d{1,2})[-/](\d{1,2})$/);
  if (match) date = new Date(Date.UTC(2026, Number(match[1]) - 1, Number(match[2])));
  match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (match) date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (date) { date.displayText = value; return date; }
  return /^[+-]?\d+(\.\d+)?$/.test(value) ? Number(value) : value;
}

class FakeRange {
  // Set by Object.assign in the constructor (declare: no class field is emitted, so the object is built as before).
  declare sheet: FakeSheet;
  declare row: number;
  declare column: number;
  declare rowCount: number;
  declare columnCount: number;
  constructor(sheet: FakeSheet, row: number, column: number, rowCount: number, columnCount: number) {
    Object.assign(this, { sheet, row, column, rowCount, columnCount });
  }
  getValues(): SheetCell[][] {
    this.sheet.valueReads = (this.sheet.valueReads || 0) + 1;
    return Array.from({ length: this.rowCount }, (_, r) => Array.from(
      { length: this.columnCount }, (_, c) => this.sheet.values[this.row - 1 + r]?.[this.column - 1 + c] ?? ''
    ));
  }
  setValues(values: SheetCell[][]) {
    for (let r = 0; r < this.rowCount; r += 1) {
      const rowIndex = this.row - 1 + r;
      this.sheet.values[rowIndex] ||= [];
      for (let c = 0; c < this.columnCount; c += 1) {
        const format = this.sheet.cellFormats[`${this.row + r},${this.column + c}`] || 'General';
        this.sheet.values[rowIndex][this.column - 1 + c] = format === '@' ? values[r][c] : autoParse(values[r][c]);
      }
    }
    return this;
  }
  getDisplayValues() {
    const display = this.sheet.dateDisplay || ((date: Date) => date.toISOString());
    return this.getValues().map((row) => row.map((value) => (Object.prototype.toString.call(value) === '[object Date]' ? ((value as DisplayDate).displayText || display(value as DisplayDate)) : String(value))));
  }
  getNumberFormats() {
    return Array.from({ length: this.rowCount }, (_, r) => Array.from(
      { length: this.columnCount }, (_, c) => this.sheet.cellFormats[`${this.row + r},${this.column + c}`] || 'General'
    ));
  }
  setNumberFormats(formats: string[][]) {
    for (let r = 0; r < this.rowCount; r += 1) for (let c = 0; c < this.columnCount; c += 1) this.sheet.cellFormats[`${this.row + r},${this.column + c}`] = formats[r][c];
    return this;
  }
  setNumberFormat(format: string) {
    this.sheet.formats.push({ row: this.row, column: this.column, format });
    for (let r = 0; r < this.rowCount; r += 1) for (let c = 0; c < this.columnCount; c += 1) this.sheet.cellFormats[`${this.row + r},${this.column + c}`] = format;
    return this;
  }
  setFontWeight() { return this; }
}

// A sheet protection as Apps Script makes it: a new one starts with the file owner as its only editor here.
class FakeProtection {
  declare editors: string[]; declare warningOnly: boolean; declare description: string;
  constructor(editors: string[]) { this.editors = editors.slice(); this.warningOnly = false; this.description = ''; }
  getEditors() { return this.editors.map((email) => ({ getEmail: () => email })); }
  addEditors(emails: string[]) { emails.forEach((email) => { if (this.editors.indexOf(email) < 0) this.editors.push(email); }); return this; }
  removeEditors(emails: string[]) { this.editors = this.editors.filter((email) => emails.indexOf(email) < 0); return this; }
  isWarningOnly() { return this.warningOnly; }
  setWarningOnly(value: boolean) { this.warningOnly = value; return this; }
  canDomainEdit(): boolean { throw new Error('not a Google Workspace domain'); }
  setDomainEdit() { return this; }
  getDescription() { return this.description; }
  setDescription(value: string) { this.description = value; return this; }
}

class FakeSheet {
  // Set in the constructor; the optional ones only by tests (declare: no class field is emitted).
  declare name: string;
  declare values: SheetCell[][];
  declare formats: { row: number; column: number; format: string }[];
  declare cellFormats: Record<string, string>;
  declare dataRangeCalls: number;
  /** Counts getValues calls. */
  declare valueReads?: number;
  /** How a date cell is shown when it has no displayText (default: its ISO text). */
  declare dateDisplay?: (date: Date) => string;
  constructor(name: string) { this.name = name; this.values = []; this.formats = []; this.cellFormats = {}; this.dataRangeCalls = 0; }
  /** Sheet protections made by protect(). */
  declare protections?: FakeProtection[];
  getProtections() { return (this.protections || []).slice(); }
  protect() { const protection = new FakeProtection([]); this.protections = (this.protections || []).concat(protection); return protection; }
  getName() { return this.name; }
  setName(name: string) { this.name = name; return this; }
  getLastRow() { return this.values.length; }
  getLastColumn() { return Math.max(0, ...this.values.map((row) => row.length)); }
  getRange(row: number, column: number, rowCount = 1, columnCount = 1) { return new FakeRange(this, row, column, rowCount, columnCount); }
  getDataRange() { this.dataRangeCalls += 1; return this.getRange(1, 1, Math.max(this.getLastRow(), 1), Math.max(this.getLastColumn(), 1)); }
}

class FakeSpreadsheet {
  declare sheets: FakeSheet[];
  constructor() { this.sheets = []; }
  getId() { return 'fake-spreadsheet-id'; }
  getSheetByName(name: string) { return this.sheets.find((sheet) => sheet.name === name) || null; }
  insertSheet(name: string) { const sheet = new FakeSheet(name); this.sheets.push(sheet); return sheet; }
  getSheets() { return this.sheets.slice(); }
  deleteSheet(sheet: FakeSheet) { this.sheets = this.sheets.filter((item) => item !== sheet); }
}

function createSpreadsheetApp(spreadsheet: FakeSpreadsheet) { return { getActiveSpreadsheet: () => spreadsheet, ProtectionType: { SHEET: 'SHEET', RANGE: 'RANGE' } }; }

// Mirrors Sheets.Spreadsheets.Values.batchGet with FORMATTED_STRING date rendering; `calls` records the requested ranges.
function createSheetsService(spreadsheet: FakeSpreadsheet, calls: string[][] = []) {
  return { Spreadsheets: { Values: { batchGet(id: string, options: { ranges: string[] }) {
    calls.push(options.ranges.slice());
    return { valueRanges: options.ranges.map((range) => {
      const sheet = spreadsheet.getSheetByName(range.match(/'([^']+)'/)![1])!;
      const display = sheet.dateDisplay || ((date: Date) => date.toISOString());
      return { range, majorDimension: 'ROWS', values: sheet.values.map((row) => row.map((value) => (Object.prototype.toString.call(value) === '[object Date]' ? ((value as DisplayDate).displayText || display(value as DisplayDate)) : value))) };
    }) };
  } } } };
}

export { FakeSpreadsheet, FakeSheet, FakeProtection, FakeRange, createSpreadsheetApp, createSheetsService };
