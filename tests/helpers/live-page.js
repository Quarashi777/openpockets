// Opens the real ui/index.html in Chromium with the real Apps Script code behind google.script.run.
process.env.PLAYWRIGHT_BROWSERS_PATH = '0';
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { loadAppsScript } = require('./apps-script-env');
const { addWorkshop } = require('./workshop');
const { FakeSpreadsheet, createSpreadsheetApp } = require('./fake-spreadsheet');

const root = path.resolve(__dirname, '..', '..');
const FILES = ['Config.gs', 'SheetRepo.gs', 'ApiResponse.gs', 'AuthService.gs', 'MasterService.gs', 'GeneralSettings.gs', 'AiProviders.gs', 'AiProviderAnthropic.gs', 'AiProviderGemini.gs', 'AiProviderOpenAiCompat.gs', 'TransactionService.gs', 'DateService.gs', 'DashboardService.gs', 'ReceiptCalculation.gs', 'ReceiptService.gs'];
const FIXED_NOW = '2026-10-13T05:00:00Z';

function buildServer() {
  const spreadsheet = new FakeSpreadsheet();
  spreadsheet.getId = () => 'sheet';
  const Sheets = { Spreadsheets: { Values: { batchGet(id, options) {
    // dateTimeRenderOption FORMATTED_STRING: Sheets returns dates as the text the user sees.
    return { valueRanges: options.ranges.map((range) => {
      const sheet = spreadsheet.getSheetByName(range.match(/'([^']+)'/)[1]);
      const display = sheet.dateDisplay || ((date) => date.toISOString());
      // Like Sheets, only the columns up to the range's last column are returned.
      const width = range.match(/:([A-Z]+)/)[1].split('').reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0);
      return { range, majorDimension: 'ROWS', values: sheet.values.map((row) => row.slice(0, width).map((value) => (Object.prototype.toString.call(value) === '[object Date]' ? display(value) : value))) };
    }) };
  } } } };
  const context = loadAppsScript(FILES.map((name) => path.join(root, 'src', name)), {
    SpreadsheetApp: createSpreadsheetApp(spreadsheet), Sheets,
    Session: { getActiveUser: () => ({ getEmail: () => 'owner@example.com' }) },
    Utilities: { formatDate: (date, zone, pattern) => pattern === 'XXX' ? (new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' }).formatToParts(date).find((part) => part.type === 'timeZoneName').value.slice(3) || 'Z') : '2026-10-13T12:00:00+07:00', getUuid: () => Math.random().toString(36).slice(2) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => null }) },
    console
  });
  context.initializeSheets_();
  addWorkshop(context);
  spreadsheet.getSheetByName('users').values.push(['owner@example.com', 'Owner', 'owner', true, 'now']);
  spreadsheet.getSheetByName('businesses').values.push(['shop', 'ร้านค้า', 'Shop', true, 3, '', 'now'], ['studio', 'สตูดิโอ', 'Studio', true, 4, '', 'now']);
  spreadsheet.getSheetByName('categories').values.push(['sh_sales', 'shop', 'income', 'ร้านค้า', 'Sales', '', 1, true], ['sd_sales', 'studio', 'income', 'ขายผลงาน', 'Sales', '', 1, true]);
  const add = (id, businessId, type, date, amount, categoryId) => context.appendRow_('transactions', {
    id, businessId, type, date, amount, categoryId, vendor: id, note: '', paymentMethod: '', inputMethod: 'manual', receiptFileId: '', receiptUrl: '',
    createdBy: 'owner@example.com', createdAt: date + 'T10:00:00+07:00', updatedAt: 'u' + id, status: 'active', requestId: 'r' + id
  });
  add('a', 'household', 'expense', '2026-10-02', 100, 'hh_food');
  add('b', 'household', 'income', '2026-10-05', 5000, 'hh_salary');
  add('c', 'workshop', 'expense', '2026-10-03', 200, 'ws_materials');
  add('d', 'workshop', 'income', '2026-10-10', 900, 'ws_sales');
  add('e', 'shop', 'income', '2026-10-08', 300, 'sh_sales');
  add('f', 'studio', 'income', '2026-10-09', 150, 'sd_sales');
  add('g', 'studio', 'income', '2026-03-02', 70, 'sd_sales');
  return context;
}

function pageHtml() {
  const ui = path.join(root, 'src', 'ui');
  return fs.readFileSync(path.join(ui, 'index.html'), 'utf8')
    .replace(/<\?!= include_\('ui\/([a-z0-9-]+)'\); \?>/g, (_, name) => fs.readFileSync(path.join(ui, name + '.html'), 'utf8'));
}

// google.script.run hands the client `null` when the return value holds a Date or a non-finite number.
function serializeLikeAppsScript(value) {
  const illegal = (item) => {
    if (Object.prototype.toString.call(item) === '[object Date]' || (typeof item === 'number' && !Number.isFinite(item))) return true;
    return item !== null && typeof item === 'object' && Object.values(item).some(illegal);
  };
  return illegal(value) ? null : JSON.parse(JSON.stringify(value));
}

// `seed(server)` edits the fake spreadsheet before the page opens.
// `intercept(name, args, server)` may return a response (or a Promise that never settles) to replace the real server call.
async function openApp({ delay = 20, intercept, seed, browserType = chromium, pageOptions } = {}) {
  const server = buildServer();
  if (seed) seed(server);
  const calls = [];
  const consoleErrors = [];
  const browser = await browserType.launch({ headless: true });
  const page = await browser.newPage(pageOptions || { viewport: { width: 420, height: 900 } });
  page.setDefaultTimeout(5000);
  await page.clock.setFixedTime(FIXED_NOW);
  page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text()); });
  page.on('pageerror', (error) => consoleErrors.push('pageerror: ' + error.message));
  await page.exposeFunction('__server', async (name, args) => {
    calls.push({ name, args });
    await new Promise((resolve) => setTimeout(resolve, delay));
    if (intercept) {
      const replaced = await intercept(name, args, server);
      if (replaced !== undefined) return JSON.parse(JSON.stringify(replaced));
    }
    return serializeLikeAppsScript(server[name](...args));
  });
  await page.addInitScript(() => {
    function runner(success, failure) {
      return new Proxy({}, { get(_, name) {
        if (name === 'withSuccessHandler') return (handler) => runner(handler, failure);
        if (name === 'withFailureHandler') return (handler) => runner(success, handler);
        return (...args) => { window.__server(name, args).then((result) => success && success(result), (error) => failure && failure(error)); };
      } });
    }
    window.google = { script: { run: runner(null, null) } };
  });
  await page.route('http://app.local/', (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: pageHtml() }));
  await page.goto('http://app.local/');
  await page.waitForFunction(() => document.getElementById('status').hidden);
  return { page, browser, server, calls, consoleErrors };
}

module.exports = { openApp };
