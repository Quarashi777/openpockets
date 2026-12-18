// Tools for moving to the split layout (docs/08): the code stays in the bound spreadsheet, the data moves to a separate
// data spreadsheet that members are shared on. All are run by the owner from the editor and log a JSON report.
// Being public they are also callable from google.script.run, so each is limited to an active owner.

interface SheetSummary {
  name: string;
  rows: number;
  columns: number;
  amountTotals: Record<string, number>;
  firstRow: string;
  lastRow: string;
  formulas: number;
  hidden: boolean;
  errorCells: number;
  valuesHash: string;
  displayHash: string;
}

interface SpreadsheetComparison {
  match: boolean;
  differences: string[];
  source: SheetSummary[];
  target: SheetSummary[];
}

// Columns holding money: amount and every *_satang column.
function isAmountHeader_(header: string): boolean {
  return /amount|satang/.test(header);
}

function splitHash_(value: unknown): string {
  return Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, JSON.stringify(value), Utilities.Charset.UTF_8));
}

// Every cell is compared through hashes of its value and of its displayed text, so a date, a text value turned into a date
// or number, and a formula turned into #REF! all show up, not only in the first and last rows.
function summarizeSheet_(sheet: GoogleAppsScript.Spreadsheet.Sheet): SheetSummary {
  const rows = sheet.getLastRow();
  const columns = sheet.getLastColumn();
  const range = rows && columns ? sheet.getRange(1, 1, rows, columns) : null;
  const values = range ? range.getValues() : [];
  const formulas = range ? range.getFormulas() : [];
  const display = range ? range.getDisplayValues() : [];
  const headers = (values[0] || []).map(String);
  const amountTotals: Record<string, number> = {};
  headers.forEach((header, index) => {
    if (!isAmountHeader_(header)) return;
    amountTotals[header] = values.slice(1).reduce((sum, row) => sum + (Number(row[index]) || 0), 0);
  });
  return {
    name: sheet.getName(), rows: rows, columns: columns, amountTotals: amountTotals,
    firstRow: JSON.stringify(values[0] || []), lastRow: JSON.stringify(values[values.length - 1] || []),
    formulas: formulas.reduce((count, row) => count + row.filter((cell) => cell !== '').length, 0),
    hidden: sheet.isSheetHidden(),
    errorCells: display.reduce((count, row) => count + row.filter((cell) => /^#(REF!|N\/A|VALUE!|DIV\/0!|NAME\?|NUM!|NULL!|ERROR!)/.test(cell)).length, 0),
    valuesHash: splitHash_(values),
    displayHash: splitHash_(display)
  };
}

function summarizeSpreadsheet_(spreadsheet: GoogleAppsScript.Spreadsheet.Spreadsheet): SheetSummary[] {
  return spreadsheet.getSheets().map(summarizeSheet_);
}

// Read only: compares sheet order, row and column counts, money totals, formula counts and the first and last rows.
function compareSpreadsheets_(source: GoogleAppsScript.Spreadsheet.Spreadsheet, target: GoogleAppsScript.Spreadsheet.Spreadsheet): SpreadsheetComparison {
  const a = summarizeSpreadsheet_(source);
  const b = summarizeSpreadsheet_(target);
  const differences: string[] = [];
  const namesA = a.map((item) => item.name).join(',');
  const namesB = b.map((item) => item.name).join(',');
  if (namesA !== namesB) differences.push('sheet order: ' + namesA + ' vs ' + namesB);
  a.forEach((left) => {
    const right = b.find((item) => item.name === left.name);
    if (!right) { differences.push(left.name + ': missing in target'); return; }
    (['rows', 'columns', 'formulas', 'hidden', 'errorCells', 'firstRow', 'lastRow', 'valuesHash', 'displayHash'] as const).forEach((key) => {
      if (left[key] !== right[key]) differences.push(left.name + ' ' + key + ': ' + left[key] + ' vs ' + right[key]);
    });
    const totalsA = JSON.stringify(left.amountTotals);
    const totalsB = JSON.stringify(right.amountTotals);
    if (totalsA !== totalsB) differences.push(left.name + ' amount totals: ' + totalsA + ' vs ' + totalsB);
  });
  b.forEach((item) => { if (item.errorCells) differences.push(item.name + ': ' + item.errorCells + ' error cells in target'); });
  return { match: differences.length === 0, differences: differences, source: a, target: b };
}

// The split tools move the sheets of a bound spreadsheet; the hosted app (a standalone project) has none, and its runs log into
// the deploying owner's project, so they stop before reading anything there.
function requireBoundInstall_(): void {
  if (!boundSpreadsheet_()) throw new Error('Only for an install bound to a spreadsheet');
}

function logSplitReport_<T>(name: string, report: T): T {
  console.log(logSafe_(name + ' ' + JSON.stringify(report)));
  return report;
}

function withSplitLock_<T>(operation: () => T): T {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try { return operation(); } finally { lock.releaseLock(); }
}

// The folder the data spreadsheet goes in: the parent of the receipts root (Finance in Finance/receipts).
function financeFolder_(): GoogleAppsScript.Drive.Folder {
  const rootId = (readAll_('settings').find((item) => item.key === 'drive_root_folder_id') || {} as Partial<SettingRow>).value;
  if (!rootId) throw new Error('drive_root_folder_id is not set');
  const parents = DriveApp.getFolderById(String(rootId)).getParents();
  if (!parents.hasNext()) throw new Error('The receipts folder has no parent folder');
  const folder = parents.next();
  if (parents.hasNext()) throw new Error('The receipts folder has more than one parent folder');
  return folder;
}

// Read only: what a sheet copy may not carry over or may break (formulas, validation, protection, named ranges).
function inspectDataSpreadsheet(): ApiResponse<Record<string, unknown>> {
  return apiCall_(function () {
    requireBoundInstall_();
    requireOwner_();
    const spreadsheet = dataSpreadsheet_();
    const sheets = spreadsheet.getSheets().map((sheet) => {
      const rows = sheet.getLastRow();
      const columns = sheet.getLastColumn();
      const range = rows && columns ? sheet.getRange(1, 1, rows, columns) : null;
      const formulaCells: string[] = [];
      let validations = 0;
      if (range) {
        range.getFormulas().forEach((row, r) => row.forEach((cell, c) => { if (cell) formulaCells.push(sheet.getRange(r + 1, c + 1).getA1Notation() + ' ' + cell); }));
        range.getDataValidations().forEach((row) => row.forEach((cell) => { if (cell) validations += 1; }));
      }
      return { name: sheet.getName(), rows: rows, columns: columns, formulas: formulaCells.length, formulaSamples: formulaCells.slice(0, 10), validations: validations, frozenRows: sheet.getFrozenRows(), hidden: sheet.isSheetHidden() };
    });
    return logSplitReport_('inspectDataSpreadsheet', {
      spreadsheetId: spreadsheet.getId(), name: spreadsheet.getName(), sheets: sheets,
      protections: spreadsheet.getProtections(SpreadsheetApp.ProtectionType.SHEET).length + spreadsheet.getProtections(SpreadsheetApp.ProtectionType.RANGE).length,
      namedRanges: spreadsheet.getNamedRanges().map((item) => item.getName())
    });
  });
}

// Copies the data spreadsheet whole to the root of the owner's My Drive (outside Finance), shared with nobody, and checks it.
// The copy carries the bound script too, so it must never be shared.
function backupSpreadsheet(): ApiResponse<Record<string, unknown>> {
  return apiCall_(function () {
    requireBoundInstall_();
    requireOwner_();
    return withSplitLock_(function () {
      const source = dataSpreadsheet_();
      const name = 'backup_' + Utilities.formatDate(new Date(), appTimezone_(), 'yyyyMMdd-HHmm') + '_' + source.getName();
      const file = DriveApp.getFileById(source.getId()).makeCopy(name, DriveApp.getRootFolder());
      const comparison = compareSpreadsheets_(source, SpreadsheetApp.openById(file.getId()));
      const editors = file.getEditors().length + file.getViewers().length;
      const access = String(file.getSharingAccess());
      return logSplitReport_('backupSpreadsheet', { backupId: file.getId(), name: name, match: comparison.match, differences: comparison.differences, sharedWith: editors, sharingAccess: access, private: editors === 0 && access === 'PRIVATE' });
    });
  });
}

// Makes a new data spreadsheet in the Finance folder and copies every sheet of the bound spreadsheet into it in order.
// Sheet.copyTo keeps formulas, values, formats and column widths; the bound spreadsheet is only read. The new id is kept in
// STAGED_DATA_SPREADSHEET_ID, which the app does not read: the switch is switchToDataSpreadsheet (or setting DATA_SPREADSHEET_ID to it by hand).
function copyToDataSpreadsheet(): ApiResponse<Record<string, unknown>> {
  return apiCall_(function () {
    requireBoundInstall_();
    requireOwner_();
    const properties = PropertiesService.getUserProperties();
    if (properties.getProperty('DATA_SPREADSHEET_ID')) throw new Error('DATA_SPREADSHEET_ID is already set');
    return withSplitLock_(function () {
      const source = SpreadsheetApp.getActiveSpreadsheet();
      const folder = financeFolder_();
      const target = SpreadsheetApp.create(DATA_SPREADSHEET_NAME_);
      DriveApp.getFileById(target.getId()).moveTo(folder);
      const placeholder = target.getSheets()[0];
      placeholder.setName('__split_placeholder__');
      source.getSheets().forEach((sheet) => { sheet.copyTo(target).setName(sheet.getName()); });
      target.deleteSheet(placeholder);
      properties.setProperty('STAGED_DATA_SPREADSHEET_ID', target.getId());
      const comparison = compareSpreadsheets_(source, target);
      return logSplitReport_('copyToDataSpreadsheet', { dataSpreadsheetId: target.getId(), folder: folder.getName(), match: comparison.match, differences: comparison.differences });
    });
  });
}

// Read only: compares the bound spreadsheet with the data spreadsheet (DATA_SPREADSHEET_ID, else the staged copy).
function compareDataSpreadsheet(): ApiResponse<Record<string, unknown>> {
  return apiCall_(function () {
    requireBoundInstall_();
    requireOwner_();
    const properties = PropertiesService.getUserProperties();
    const targetId = properties.getProperty('DATA_SPREADSHEET_ID') || properties.getProperty('STAGED_DATA_SPREADSHEET_ID');
    if (!targetId) throw new Error('No data spreadsheet to compare');
    const comparison = compareSpreadsheets_(SpreadsheetApp.getActiveSpreadsheet(), SpreadsheetApp.openById(targetId));
    return logSplitReport_('compareDataSpreadsheet', { targetId: targetId, match: comparison.match, differences: comparison.differences, source: comparison.source });
  });
}

// The switch: sets DATA_SPREADSHEET_ID to the staged copy only when it still matches the bound spreadsheet, then forgets the
// staged id. On any difference nothing changes and the differences are reported. Run after stopping writes (docs/08).
function switchToDataSpreadsheet(): ApiResponse<Record<string, unknown>> {
  return apiCall_(function () {
    requireBoundInstall_();
    requireOwner_();
    const properties = PropertiesService.getUserProperties();
    if (properties.getProperty('DATA_SPREADSHEET_ID')) throw new Error('DATA_SPREADSHEET_ID is already set');
    const stagedId = properties.getProperty('STAGED_DATA_SPREADSHEET_ID');
    if (!stagedId) throw new Error('No staged data spreadsheet: run copyToDataSpreadsheet first');
    return withSplitLock_(function () {
      const comparison = compareSpreadsheets_(SpreadsheetApp.getActiveSpreadsheet(), SpreadsheetApp.openById(stagedId));
      if (comparison.match) {
        properties.setProperty('DATA_SPREADSHEET_ID', stagedId);
        properties.deleteProperty('STAGED_DATA_SPREADSHEET_ID');
      }
      return logSplitReport_('switchToDataSpreadsheet', { switched: comparison.match, dataSpreadsheetId: stagedId, differences: comparison.differences });
    });
  });
}
