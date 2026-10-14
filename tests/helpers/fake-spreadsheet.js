// Sheets parses typed text in cells that are not formatted as plain text: "7-11" and "1/2" become dates, "0012" becomes 12.
function autoParse(value) {
  if (typeof value !== 'string') return value;
  let date = null;
  let match = value.match(/^(\d{1,2})[-/](\d{1,2})$/);
  if (match) date = new Date(Date.UTC(2026, Number(match[1]) - 1, Number(match[2])));
  match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (match) date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (date) { date.displayText = value; return date; }
  return /^[+-]?\d+(\.\d+)?$/.test(value) ? Number(value) : value;
}

class FakeRange {
  constructor(sheet, row, column, rowCount, columnCount) {
    Object.assign(this, { sheet, row, column, rowCount, columnCount });
  }
  getValues() {
    this.sheet.valueReads = (this.sheet.valueReads || 0) + 1;
    return Array.from({ length: this.rowCount }, (_, r) => Array.from(
      { length: this.columnCount }, (_, c) => this.sheet.values[this.row - 1 + r]?.[this.column - 1 + c] ?? ''
    ));
  }
  setValues(values) {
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
    const display = this.sheet.dateDisplay || ((date) => date.toISOString());
    return this.getValues().map((row) => row.map((value) => (Object.prototype.toString.call(value) === '[object Date]' ? (value.displayText || display(value)) : String(value))));
  }
  getNumberFormats() {
    return Array.from({ length: this.rowCount }, (_, r) => Array.from(
      { length: this.columnCount }, (_, c) => this.sheet.cellFormats[`${this.row + r},${this.column + c}`] || 'General'
    ));
  }
  setNumberFormats(formats) {
    for (let r = 0; r < this.rowCount; r += 1) for (let c = 0; c < this.columnCount; c += 1) this.sheet.cellFormats[`${this.row + r},${this.column + c}`] = formats[r][c];
    return this;
  }
  setNumberFormat(format) {
    this.sheet.formats.push({ row: this.row, column: this.column, format });
    for (let r = 0; r < this.rowCount; r += 1) for (let c = 0; c < this.columnCount; c += 1) this.sheet.cellFormats[`${this.row + r},${this.column + c}`] = format;
    return this;
  }
  setFontWeight() { return this; }
}

class FakeSheet {
  constructor(name) { this.name = name; this.values = []; this.formats = []; this.cellFormats = {}; this.dataRangeCalls = 0; }
  getName() { return this.name; }
  getLastRow() { return this.values.length; }
  getLastColumn() { return Math.max(0, ...this.values.map((row) => row.length)); }
  getRange(row, column, rowCount = 1, columnCount = 1) { return new FakeRange(this, row, column, rowCount, columnCount); }
  getDataRange() { this.dataRangeCalls += 1; return this.getRange(1, 1, Math.max(this.getLastRow(), 1), Math.max(this.getLastColumn(), 1)); }
}

class FakeSpreadsheet {
  constructor() { this.sheets = []; }
  getId() { return 'fake-spreadsheet-id'; }
  getSheetByName(name) { return this.sheets.find((sheet) => sheet.name === name) || null; }
  insertSheet(name) { const sheet = new FakeSheet(name); this.sheets.push(sheet); return sheet; }
  getSheets() { return this.sheets.slice(); }
}

function createSpreadsheetApp(spreadsheet) { return { getActiveSpreadsheet: () => spreadsheet }; }

// Mirrors Sheets.Spreadsheets.Values.batchGet with FORMATTED_STRING date rendering; `calls` records the requested ranges.
function createSheetsService(spreadsheet, calls = []) {
  return { Spreadsheets: { Values: { batchGet(id, options) {
    calls.push(options.ranges.slice());
    return { valueRanges: options.ranges.map((range) => {
      const sheet = spreadsheet.getSheetByName(range.match(/'([^']+)'/)[1]);
      const display = sheet.dateDisplay || ((date) => date.toISOString());
      return { range, majorDimension: 'ROWS', values: sheet.values.map((row) => row.map((value) => (Object.prototype.toString.call(value) === '[object Date]' ? (value.displayText || display(value)) : value))) };
    }) };
  } } } };
}

module.exports = { FakeSpreadsheet, createSpreadsheetApp, createSheetsService };
