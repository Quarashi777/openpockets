// Issue #17: the master sheets hold who is an owner and how the app is set up, so only the owners may edit them.
// Members keep edit access to the data spreadsheet for transactions and receipts; the app never writes these four
// sheets for a member (the businesses folder id write-back is optional and caught). Both functions are run by an owner
// from the editor (setupOpenPockets also protects a new install) and log a JSON report. Being public they are also callable from google.script.run, so each is limited
// to an active owner. Run protectMasterSheets again after adding or removing an owner; a copied sheet loses its protection.

const MASTER_SHEETS_: SheetName[] = ['users', 'settings', 'businesses', 'categories'];
const MASTER_PROTECTION_DESCRIPTION_ = 'Owners only (protectMasterSheets)';

function protectionEmail_(value: unknown): string { return String(value || '').trim().toLowerCase(); }

function logProtectionReport_<T>(name: string, report: T): T {
  console.log(logSafe_(name + ' ' + JSON.stringify(report)));
  return report;
}

function activeOwnerEmails_(): string[] {
  return readAll_('users')
    .filter((user) => user.role === 'owner' && isTrue_(user.active))
    .map((user) => protectionEmail_(user.email))
    .filter((email, index, emails) => email && emails.indexOf(email) === index)
    .sort();
}

function protectionEditors_(protection: GoogleAppsScript.Spreadsheet.Protection): string[] {
  return protection.getEditors().map((user) => protectionEmail_(user.getEmail()));
}

// canDomainEdit throws outside a Google Workspace domain, where domain editing does not exist.
function protectionDomainEdit_(protection: GoogleAppsScript.Spreadsheet.Protection): boolean {
  try { return protection.canDomainEdit(); } catch (error) { return false; }
}

function masterSheets_(): GoogleAppsScript.Spreadsheet.Sheet[] {
  const spreadsheet = dataSpreadsheet_();
  return MASTER_SHEETS_.map((name) => {
    const sheet = spreadsheet.getSheetByName(name);
    if (!sheet) throw new Error('Missing sheet ' + name);
    return sheet;
  });
}

// Protects users, settings, businesses and categories so only the active owners can edit them, and logs the report under
// name. Running it again changes nothing. The caller checks the runner and holds the script lock.
function applyMasterSheetProtection_(name: string): Record<string, unknown> {
  const owners = activeOwnerEmails_();
  const sheets = masterSheets_().map((sheet) => {
    const existing = sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET)[0] as GoogleAppsScript.Spreadsheet.Protection | undefined;
    const protection = existing || sheet.protect();
    const before = protectionEditors_(protection);
    let changed = false;
    if (protection.isWarningOnly()) { protection.setWarningOnly(false); changed = true; }
    if (protectionDomainEdit_(protection)) { protection.setDomainEdit(false); changed = true; }
    if (protection.getDescription() !== MASTER_PROTECTION_DESCRIPTION_) { protection.setDescription(MASTER_PROTECTION_DESCRIPTION_); changed = true; }
    const extra = before.filter((email) => owners.indexOf(email) < 0);
    const missing = owners.filter((email) => before.indexOf(email) < 0);
    if (extra.length) protection.removeEditors(extra);
    if (missing.length) protection.addEditors(missing);
    const editors = protectionEditors_(protection);
    if (editors.slice().sort().join() !== before.slice().sort().join()) changed = true;
    return { sheet: sheet.getName(), result: !existing ? 'protected' : changed ? 'updated' : 'already', editors: editors };
  });
  return logProtectionReport_(name, { owners: owners, sheets: sheets });
}

// Run by an owner from the editor: once by an existing user (v0.2.0 and before), and again after adding or removing an owner.
function protectMasterSheets(): ApiResponse<Record<string, unknown>> {
  return apiCall_(function () {
    requireOwner_();
    const lock = LockService.getScriptLock();
    lock.waitLock(30000);
    try {
      return applyMasterSheetProtection_('protectMasterSheets');
    } finally {
      lock.releaseLock();
    }
  });
}

// Read only: whether each master sheet is protected and who can edit it. ok is true when every sheet is protected,
// not warning-only, and editable only by active owners.
function inspectMasterSheetProtection(): ApiResponse<Record<string, unknown>> {
  return apiCall_(function () {
    requireOwner_();
    const owners = activeOwnerEmails_();
    const sheets = masterSheets_().map((sheet) => {
      const protections = sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET) as GoogleAppsScript.Spreadsheet.Protection[];
      const protection = protections[0];
      if (!protection) return { sheet: sheet.getName(), protected: false, warningOnly: false, domainEdit: false, editors: [] as string[], ownersOnly: false };
      const editors = protectionEditors_(protection);
      const warningOnly = protection.isWarningOnly();
      const domainEdit = protectionDomainEdit_(protection);
      return { sheet: sheet.getName(), protected: true, protections: protections.length, warningOnly: warningOnly, domainEdit: domainEdit, editors: editors, ownersOnly: protections.length === 1 && !warningOnly && !domainEdit && editors.every((email) => owners.indexOf(email) >= 0) };
    });
    return logProtectionReport_('inspectMasterSheetProtection', { ok: sheets.every((item) => item.protected && item.ownersOnly), owners: owners, sheets: sheets });
  });
}
