// Opens the real ui/index.html in Chromium with the real Apps Script code behind google.script.run.
import './playwright-browsers.ts';
import fs from 'node:fs';
import { after } from 'node:test';
import path from 'node:path';
import { chromium } from 'playwright';
import type { Browser, BrowserType } from 'playwright';
import { loadAppsScript } from './apps-script-env.ts';
import { addWorkshop } from './workshop.ts';
import { FakeSpreadsheet, createSpreadsheetApp } from './fake-spreadsheet.ts';
import type { DisplayDate } from './fake-spreadsheet.ts';

const root = path.resolve(import.meta.dirname, '..', '..');
const FILES = ['Config.js', 'SheetRepo.js', 'ApiResponse.js', 'AuthService.js', 'MasterService.js', 'GeneralSettings.js', 'AiProviders.js', 'AiProviderAnthropic.js', 'AiProviderGemini.js', 'AiProviderOpenAiCompat.js', 'TransactionService.js', 'DateService.js', 'DashboardService.js', 'ReceiptCalculation.js', 'ReceiptService.js', 'SavingsService.js'];
const FIXED_NOW = '2026-10-13T05:00:00Z';

// Every browser openApp starts, until it closes. A browser left open (openApp or a test's own setup failed before the
// test's finally) keeps the test process alive, so it never exits and its browser processes stay; each file closes the
// rest once its tests are done.
const openBrowsers = new Set<Browser>();
after(() => Promise.all([...openBrowsers].map((browser) => browser.close())));

/** A call the page made through google.script.run: a ClientApi function and its arguments. */
export type ApiCall = { [K in keyof ClientApi]: { name: K; args: Parameters<ClientApi[K]> } }[keyof ClientApi];
/** The app's server code with the fake spreadsheet and services behind it. */
export type LiveServer = ReturnType<typeof buildServer>;
/** An intercept gets the call's name and arguments and the server; it returns a reply, or undefined to let the server answer. */
export type Intercept = (name: keyof ClientApi, args: unknown[], server: LiveServer) => unknown;

export interface OpenAppOptions {
  delay?: number;
  intercept?: Intercept;
  seed?: (server: LiveServer) => void;
  browserType?: BrowserType;
  pageOptions?: Parameters<Browser['newPage']>[0];
}

function buildServer() {
  const spreadsheet = new FakeSpreadsheet();
  spreadsheet.getId = () => 'sheet';
  const Sheets = { Spreadsheets: { Values: { batchGet(id: string, options: { ranges: string[] }) {
    // dateTimeRenderOption FORMATTED_STRING: Sheets returns dates as the text the user sees.
    return { valueRanges: options.ranges.map((range) => {
      const sheet = spreadsheet.getSheetByName(range.match(/'([^']+)'/)![1])!;
      const display = sheet.dateDisplay || ((date: Date) => date.toISOString());
      // Like Sheets, only the columns up to the range's last column are returned.
      const width = range.match(/:([A-Z]+)/)![1].split('').reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0);
      return { range, majorDimension: 'ROWS', values: sheet.values.map((row) => row.slice(0, width).map((value) => (Object.prototype.toString.call(value) === '[object Date]' ? display(value as DisplayDate) : value))) };
    }) };
  } } } };
  const context = loadAppsScript(FILES.map((name) => path.join(root, 'dist', name)), {
    SpreadsheetApp: createSpreadsheetApp(spreadsheet), Sheets,
    Session: { getActiveUser: () => ({ getEmail: () => 'owner@example.com' }) },
    Utilities: { formatDate: (date: Date, zone: string, pattern: string) => pattern === 'XXX' ? (new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' }).formatToParts(date).find((part) => part.type === 'timeZoneName')!.value.slice(3) || 'Z') : '2026-10-13T12:00:00+07:00', getUuid: () => Math.random().toString(36).slice(2), base64Encode: (bytes: number[]) => Buffer.from(bytes).toString('base64') },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => null }) },
    console
  });
  context.initializeSheets_();
  addWorkshop(context);
  spreadsheet.getSheetByName('users')!.values.push(['owner@example.com', 'Owner', 'owner', true, 'now']);
  spreadsheet.getSheetByName('businesses')!.values.push(['shop', 'ร้านค้า', 'Shop', true, 3, '', 'now'], ['studio', 'สตูดิโอ', 'Studio', true, 4, '', 'now']);
  spreadsheet.getSheetByName('categories')!.values.push(['sh_sales', 'shop', 'income', 'ร้านค้า', 'Sales', '', 1, true], ['sd_sales', 'studio', 'income', 'ขายผลงาน', 'Sales', '', 1, true]);
  const add = (id: string, businessId: string, type: TransactionType, date: string, amount: number, categoryId: string) => context.appendRow_('transactions', {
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
  const ui = path.join(root, 'dist', 'ui');
  return fs.readFileSync(path.join(ui, 'index.html'), 'utf8')
    .replace(/<\?!= include_\('ui\/([a-z0-9-]+)'\); \?>/g, (_, name: string) => fs.readFileSync(path.join(ui, name + '.html'), 'utf8'));
}

// google.script.run hands the client `null` when the return value holds a Date or a non-finite number.
function serializeLikeAppsScript(value: unknown) {
  const illegal = (item: unknown): boolean => {
    if (Object.prototype.toString.call(item) === '[object Date]' || (typeof item === 'number' && !Number.isFinite(item))) return true;
    return item !== null && typeof item === 'object' && Object.values(item).some(illegal);
  };
  return illegal(value) ? null : JSON.parse(JSON.stringify(value));
}

// `seed(server)` edits the fake spreadsheet before the page opens.
// `intercept(name, args, server)` may return a response (or a Promise that never settles) to replace the real server call.
async function openApp({ delay = 20, intercept, seed, browserType = chromium, pageOptions }: OpenAppOptions = {}) {
  const server = buildServer();
  if (seed) seed(server);
  const calls: ApiCall[] = [];
  const consoleErrors: string[] = [];
  const browser = await browserType.launch({ headless: true });
  openBrowsers.add(browser);
  browser.on('disconnected', () => openBrowsers.delete(browser));
  const page = await browser.newPage(pageOptions || { viewport: { width: 420, height: 900 } });
  page.setDefaultTimeout(5000);
  await page.clock.setFixedTime(FIXED_NOW);
  page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text()); });
  page.on('pageerror', (error) => consoleErrors.push('pageerror: ' + error.message));
  // The page sends only ClientApi names (tests/server-api-contract.test.ts) with their arguments.
  await page.exposeFunction('__server', async <K extends keyof ClientApi>(name: K, args: Parameters<ClientApi[K]>) => {
    const call = { name, args } as ApiCall;
    calls.push(call);
    await new Promise((resolve) => setTimeout(resolve, delay));
    if (intercept) {
      const replaced = await intercept(name, args, server);
      if (replaced !== undefined) return JSON.parse(JSON.stringify(replaced));
    }
    return serializeLikeAppsScript((server[name] as (...args: unknown[]) => unknown)(...args));
  });
  await page.addInitScript(() => {
    type Handler = ((value: unknown) => void) | null;
    // The proxy answers every ClientApi name, as google.script.run does.
    function runner(success: Handler, failure: Handler): GoogleScriptRun {
      return new Proxy({} as GoogleScriptRun, { get(_, name) {
        if (name === 'withSuccessHandler') return (handler: Handler) => runner(handler, failure);
        if (name === 'withFailureHandler') return (handler: Handler) => runner(success, handler);
        return (...args: unknown[]) => { window.__server(name as string, args).then((result) => success && success(result), (error) => failure && failure(error)); };
      } });
    }
    window.google = { script: { run: runner(null, null) } };
  });
  await page.route('http://app.local/', (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: pageHtml() }));
  await page.goto('http://app.local/');
  await page.waitForFunction(() => document.getElementById('status')!.hidden);
  return { page, browser, server, calls, consoleErrors };
}

export { openApp };
