import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { loadAppsScript } from './helpers/apps-script-env.ts';
import { addWorkshop } from './helpers/workshop.ts';
import { FakeSpreadsheet, createSpreadsheetApp } from './helpers/fake-spreadsheet.ts';
const src = (name: string) => path.resolve(import.meta.dirname, '..', 'dist', name);

function subject(withSeptemberSeed?: boolean) {
  const spreadsheet = new FakeSpreadsheet();
  spreadsheet.getId = () => 'dashboard-test-sheet';
  const calls: string[][] = [];
  const Sheets = { Spreadsheets: { Values: { batchGet(id: string, options: { ranges: string[] }) {
    calls.push(options.ranges);
    return { valueRanges: options.ranges.map((range) => ({ range, values: spreadsheet.getSheetByName(range.match(/'([^']+)'/)![1])!.values })) };
  } } } };
  const context = loadAppsScript(['Config.js','SheetRepo.js','ApiResponse.js','AuthService.js','MasterService.js', 'SavingsService.js', 'GeneralSettings.js', 'AiProviders.js', 'AiProviderAnthropic.js', 'AiProviderGemini.js', 'AiProviderOpenAiCompat.js','TransactionService.js','DateService.js','DashboardService.js'].map(src), {
    SpreadsheetApp: createSpreadsheetApp(spreadsheet), Session: { getActiveUser: () => ({ getEmail: () => 'owner@example.com' }) },
    Utilities: { formatDate: () => '2026-09-10T12:00:00+07:00' }, Sheets
  });
  context.initializeSheets_();
  addWorkshop(context);
  spreadsheet.getSheetByName('businesses')!.values.push(['old_shop','ร้านเก่า','Old',false,3,'','now']);
  spreadsheet.getSheetByName('categories')!.values.push(['old_other','old_shop','expense','อื่นๆ','Other','',1,false]);
  const add = (id: string,businessId: string,type: TransactionType,date: string,amount: number,categoryId: string) => context.appendRow_('transactions', { id,businessId,type,date,amount,categoryId,vendor:id,note:'',paymentMethod:'',inputMethod:'manual',receiptFileId:'',receiptUrl:'',createdBy:'owner@example.com',createdAt:`${date}T10:00`,updatedAt:'u',aiConfidence:'',aiModel:'',status:'active',requestId:`r-${id}` });
  if (withSeptemberSeed !== false) {
    add('a','household','income','2026-09-01',1000,'hh_salary');
    add('b','household','expense','2026-09-02',100,'hh_food');
    add('c','workshop','expense','2026-09-03',200,'ws_materials');
    add('d','old_shop','expense','2026-09-04',50,'old_other');
    context.appendRow_('receipt_items', { id:'item-c-1', transactionId:'c', lineNo:1, name:'วัตถุดิบ', lineKind:'product', status:'active' });
    context.appendRow_('receipt_items', { id:'item-c-2', transactionId:'c', lineNo:2, name:'ค่าจัดส่ง', lineKind:'shipping', status:'active' });
  }
  // The batchGet calls, for the test that counts them.
  (context as typeof context & { dashboardBatchCalls: string[][] }).dashboardBatchCalls = calls;
  return context as typeof context & { dashboardBatchCalls: string[][] };
}

test('weekly dashboard uses the complete August range for ALL and each business without double counting', () => {
  const context = subject(false);
  const add = (id: string,businessId: string,amount: number,categoryId: string) => context.appendRow_('transactions', { id,businessId,type:'expense',date:'2026-08-30',amount,categoryId,vendor:id,note:'',paymentMethod:'',inputMethod:'manual',receiptFileId:'',receiptUrl:'',createdBy:'owner@example.com',createdAt:'2026-08-30T10:00',updatedAt:'u',aiConfidence:'',aiModel:'',status:'active',requestId:`r-${id}` });
  add('farm-expense', 'workshop', 2790, 'ws_materials');
  add('household-expense', 'household', 399, 'hh_food');
  const params: Omit<DashboardParams, 'businessId'> = { range:'week', anchorDate:'2026-08-30' };
  const all = (context.getDashboard(Object.assign({ businessId:'ALL' }, params)) as ApiSuccess<Dashboard>).data;
  const household = (context.getDashboard(Object.assign({ businessId:'household' }, params)) as ApiSuccess<Dashboard>).data;
  const farm = (context.getDashboard(Object.assign({ businessId:'workshop' }, params)) as ApiSuccess<Dashboard>).data;

  assert.deepEqual(JSON.parse(JSON.stringify(all.period)), { from:'2026-07-27', to:'2026-09-06', label:all.period.label, range:'week' });
  assert.deepEqual(JSON.parse(JSON.stringify(all.summary)), { income:0, expense:3189, net:-3189 });
  assert.deepEqual(JSON.parse(JSON.stringify(household.summary)), { income:0, expense:399, net:-399 });
  assert.deepEqual(JSON.parse(JSON.stringify(farm.summary)), { income:0, expense:2790, net:-2790 });
  assert.equal(all.summary.expense, household.summary.expense + farm.summary.expense);
  assert.deepEqual(JSON.parse(JSON.stringify(all.series.find((bucket) => bucket.label === '8/24–8/30'))), { label:'8/24–8/30', income:0, expense:3189 });
  assert.equal(all.byCategory.reduce((sum, item) => sum + item.amount, 0), all.summary.expense);
  assert.equal(all.recent.length, 2);
});

test('getDashboard ALL equals individual sums and includes archived history', () => {
  const context = subject();
  assert.equal(typeof context.getDashboard, 'function');
  const all = (context.getDashboard({ businessId:'ALL', range:'day', anchorDate:'2026-09-10' }) as ApiSuccess<Dashboard>).data;
  const household = (context.getDashboard({ businessId:'household', range:'day', anchorDate:'2026-09-10' }) as ApiSuccess<Dashboard>).data;
  const farm = (context.getDashboard({ businessId:'workshop', range:'day', anchorDate:'2026-09-10' }) as ApiSuccess<Dashboard>).data;
  assert.deepEqual(JSON.parse(JSON.stringify(all.summary)), { income:1000, expense:350, net:650 });
  assert.equal(all.summary.income, household.summary.income + farm.summary.income);
  assert.equal(all.byCategory.length, 3);
  assert.equal(all.byCategory[0].amount, 200);
  assert.equal(all.byCategory.find((item) => item.businessId === 'old_shop')!.businessNameTh, 'ร้านเก่า');
  assert.equal(all.recent.length, 4);
  assert.equal(all.recent.find((item) => item.id === 'c')!.productName, 'วัตถุดิบ');
});

test('getDashboard returns empty series safely and validates scope', () => {
  const context = subject();
  const empty = context.getDashboard({ businessId:'household', range:'week', anchorDate:'2026-10-10' });
  assert.deepEqual(JSON.parse(JSON.stringify((empty as ApiSuccess<Dashboard>).data.summary)), { income:0, expense:0, net:0 });
  assert.equal((empty as ApiSuccess<Dashboard>).data.series.length, (context.getPeriod_ as (range: string, anchorDate: string) => Period)('week', '2026-10-10').buckets.length);
  assert.equal((context.getDashboard({ businessId:'missing', range:'day', anchorDate:'2026-09-10' }) as ApiFailure).error.code, 'VALIDATION_ERROR');
});

test('getDashboard reads users, the five dashboard ranges and settings in one batchGet without readAll', () => {
  const context = subject();
  const readAll = context.readAll_;
  const reads: Record<string, number> = {};
  context.readAll_ = function (sheetName) {
    reads[sheetName] = (reads[sheetName] || 0) + 1;
    // readAll_ is not defined here (the wrapper is expected never to run): kept as it was.
    // @ts-expect-error readAll_ is intentionally undefined here (the wrapper is never called)
    return readAll_(sheetName);
  };

  const result = context.getDashboard({ businessId:'ALL', range:'day', anchorDate:'2026-09-10' });

  assert.equal(result.ok, true);
  assert.deepEqual(reads, {});
  assert.deepEqual(JSON.parse(JSON.stringify(context.dashboardBatchCalls)), [["'users'!A1:E", "'businesses'!A1:G", "'categories'!A1:H", "'receipts'!A1:AA", "'transactions'!A1:AF", "'receipt_items'!A1:X", "'settings'!A1:B", "'savings'!A1:U"]]);
});

test('getDashboard leaves both names of a category missing from the master empty for the browser to fill (#96)', () => {
  const context = subject();
  context.appendRow_('transactions', { id:'gone', businessId:'household', type:'expense', date:'2026-09-05', amount:30, categoryId:'no_such_category', status:'active', createdAt:'2026-09-05T10:00' });
  const all = (context.getDashboard({ businessId:'ALL', range:'day', anchorDate:'2026-09-10' }) as ApiSuccess<Dashboard>).data;
  const gone = all.byCategory.find((item) => item.categoryId === 'no_such_category')!;
  assert.deepEqual([gone.nameTh, gone.nameEn, gone.amount], ['', '', 30]);
  assert.notEqual(all.byCategory.find((item) => item.categoryId === 'hh_food')!.nameTh, '');
});
