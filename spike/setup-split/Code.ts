// Throwaway verification script for the "app / data split" setup.
// Built to dist/Code.js by npm run build; paste that into the bound script of a fresh spreadsheet (the "app" spreadsheet).
// Not part of the product (src/). Results are recorded by hand in CHECKLIST.md.

const KEYS = {
  FINANCE: 'FINANCE_FOLDER_ID',
  DATA: 'DATA_SS_ID',
  RECEIPTS: 'RECEIPTS_FOLDER_ID',
  API_KEY: 'DUMMY_API_KEY'
};
const TZ = 'Asia/Bangkok';

function onOpen(): void {
  SpreadsheetApp.getUi().createMenu('Spike')
    .addItem('1. setupSpike', 'setupSpike')
    .addItem('2. shareWithMember', 'shareWithMember')
    .addItem('3. unshareMember', 'unshareMember')
    .addItem('Show state', 'showState')
    .addSeparator()
    .addItem('Probe: normal name', 'probeNormal')
    .addItem('Probe: trailing underscore', 'probeUnderscore_')
    .addSeparator()
    .addItem('Cleanup (trash Finance folder)', 'cleanupSpike')
    .addToUi();
}

// ---- menu functions (run as the person who clicks the menu) ----

function setupSpike() {
  guard_(function () {
    const props = PropertiesService.getScriptProperties();
    if (props.getProperty(KEYS.FINANCE)) {
      alert_('Already set up (or partly). Run Cleanup first.');
      return;
    }
    const finance = DriveApp.createFolder('Finance');
    props.setProperty(KEYS.FINANCE, finance.getId());
    const receipts = finance.createFolder('receipts');
    props.setProperty(KEYS.RECEIPTS, receipts.getId());
    const data = SpreadsheetApp.create('Spike Data');
    props.setProperty(KEYS.DATA, data.getId());
    DriveApp.getFileById(data.getId()).moveTo(finance);
    data.getSheets()[0].appendRow(['created_at', 'source']);
    props.setProperty(KEYS.API_KEY, 'dummy-not-a-real-key');
    Logger.log(identity_());
    alert_('Setup done: Finance / Spike Data / receipts created in your My Drive.\n\n' + identity_());
  });
}

function shareWithMember() {
  guard_(function () {
    const email = askEmail_('Member email (share DATA spreadsheet + receipts folder only)');
    if (!email) return;
    DriveApp.getFileById(need_(KEYS.DATA)).addEditor(email);
    DriveApp.getFolderById(need_(KEYS.RECEIPTS)).addEditor(email);
    alert_('Shared at ' + now_() + '\n\n' + accessSummary_(email) +
      '\n\nNow check the member inbox (and spam): did Drive send notification emails? How many?');
  });
}

function unshareMember() {
  guard_(function () {
    const email = askEmail_('Member email to remove');
    if (!email) return;
    DriveApp.getFileById(need_(KEYS.DATA)).removeEditor(email);
    DriveApp.getFolderById(need_(KEYS.RECEIPTS)).removeEditor(email);
    alert_('Removed at ' + now_() + '\n\n' + accessSummary_(email));
  });
}

function showState() {
  guard_(function () {
    const props = PropertiesService.getScriptProperties();
    const lines = (Object.keys(KEYS) as (keyof typeof KEYS)[]).map(function (name) {
      return KEYS[name] + ': ' + (props.getProperty(KEYS[name]) ? 'set' : 'not set');
    });
    alert_(identity_() + '\n\nScript Properties (names only):\n' + lines.join('\n'));
  });
}

function probeNormal() {
  alert_('probeNormal was called.');
}

function probeUnderscore_() {
  alert_('probeUnderscore_ was called.');
}

function cleanupSpike() {
  guard_(function () {
    const ui = SpreadsheetApp.getUi();
    if (ui.alert('Trash the Finance folder (with Spike Data and receipts) and clear the properties?', ui.ButtonSet.YES_NO) !== ui.Button.YES) return;
    const props = PropertiesService.getScriptProperties();
    const financeId = props.getProperty(KEYS.FINANCE);
    if (financeId) DriveApp.getFolderById(financeId).setTrashed(true);
    (Object.keys(KEYS) as (keyof typeof KEYS)[]).forEach(function (name) { props.deleteProperty(KEYS[name]); });
    alert_('Cleanup done. Empty the Drive trash by hand.');
  });
}

// For the installable-trigger copy test (CHECKLIST item i). Does nothing.
function noopTrigger() {}

// ---- web app (runs as the person who opens the URL) ----

function doGet(): GoogleAppsScript.HTML.HtmlOutput {
  const rows: string[][] = [];
  const check = function (name: string, fn: () => unknown) {
    try {
      rows.push([name, 'OK', String(fn())]);
    } catch (e) {
      rows.push([name, 'FAIL', (e as Error).message]);
    }
  };
  check('getActiveUser', function () { return Session.getActiveUser().getEmail() || '(empty)'; });
  check('getEffectiveUser', function () { return Session.getEffectiveUser().getEmail() || '(empty)'; });
  check('Script Property readable', function () {
    // Never print the value: only whether the server side can read it.
    if (!PropertiesService.getScriptProperties().getProperty(KEYS.API_KEY)) throw new Error('not readable');
    return 'readable';
  });
  check('data spreadsheet: append row', function () {
    openData_().getSheets()[0].appendRow([new Date(), 'web-app']);
    return 'appended';
  });
  check('data spreadsheet: read', function () {
    const sheet = openData_().getSheets()[0];
    const last = sheet.getRange(sheet.getLastRow(), 1).getValue();
    return 'rows=' + sheet.getLastRow() + ', last=' + (last instanceof Date ? Utilities.formatDate(last, TZ, 'yyyy-MM-dd HH:mm:ss') : last);
  });
  check('receipts: create text file', function () {
    return DriveApp.getFolderById(need_(KEYS.RECEIPTS))
      .createFile('spike-' + Date.now() + '.txt', 'spike', MimeType.PLAIN_TEXT).getName();
  });
  check('extra: open the app spreadsheet', function () {
    const app = SpreadsheetApp.getActiveSpreadsheet();
    if (!app) throw new Error('getActiveSpreadsheet returned null');
    return 'opened';
  });
  const body = rows.map(function (row) {
    return '<tr>' + row.map(function (cell) { return '<td>' + esc_(cell) + '</td>'; }).join('') + '</tr>';
  }).join('');
  return HtmlService.createHtmlOutput('<h3>Spike result (' + esc_(now_()) + ')</h3><table border="1" cellpadding="6">' + body + '</table>')
    .setTitle('Spike');
}

// ---- helpers ----

function guard_(fn: () => void): void {
  try {
    fn();
  } catch (e) {
    alert_('FAILED: ' + (e as Error).message);
  }
}

function alert_(text: string): void {
  SpreadsheetApp.getUi().alert(text);
}

function askEmail_(title: string): string | null {
  const ui = SpreadsheetApp.getUi();
  const res = ui.prompt(title);
  if (res.getSelectedButton() !== ui.Button.OK) return null;
  const email = res.getResponseText().trim().toLowerCase();
  if (email.indexOf('@') < 1) throw new Error('Not an email address');
  return email;
}

function need_(key: string): string {
  const value = PropertiesService.getScriptProperties().getProperty(key);
  if (!value) throw new Error('setupSpike has not been run (' + key + ' missing)');
  return value;
}

function openData_(): GoogleAppsScript.Spreadsheet.Spreadsheet {
  return SpreadsheetApp.openById(need_(KEYS.DATA));
}

function accessSummary_(email: string): string {
  const isEditor = function (item: GoogleAppsScript.Drive.File | GoogleAppsScript.Drive.Folder) {
    return item.getEditors().some(function (user) { return user.getEmail().toLowerCase() === email; });
  };
  return 'Member is editor of:\n' +
    '  app spreadsheet: ' + isEditor(DriveApp.getFileById(SpreadsheetApp.getActiveSpreadsheet().getId())) + '\n' +
    '  data spreadsheet: ' + isEditor(DriveApp.getFileById(need_(KEYS.DATA))) + '\n' +
    '  receipts folder: ' + isEditor(DriveApp.getFolderById(need_(KEYS.RECEIPTS)));
}

function identity_(): string {
  return 'getActiveUser: ' + (Session.getActiveUser().getEmail() || '(empty)') + '\n' +
    'getEffectiveUser: ' + (Session.getEffectiveUser().getEmail() || '(empty)');
}

function now_(): string {
  return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm:ss');
}

function esc_(text: unknown): string {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
