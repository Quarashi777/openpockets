import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { loadClientI18n } from '../helpers/client-i18n.ts';

/** A request the dashboard controller is waiting on, with the functions that settle it. */
interface PendingRequest { params: Partial<DashboardParams>; resolve: (value: unknown) => void; reject: (error: Error) => void }
/** A fake DOM node: only what the rendering touches. */
interface FakeNode { tagName?: string; textContent?: string; href?: string; children: FakeNode[] }

function subject() {
  const file = path.resolve(import.meta.dirname, '..', '..', 'dist', 'ui', 'app.html');
  if (!fs.existsSync(file)) return {};
  // renderDashboard draws the home balances with the savings screen's helpers (P9-M2), whose words come from t().
  const source = ['i18n-en.html', 'i18n-th.html', 'i18n-ja.html', 'i18n.html', 'app.html', 'savings.html'].map((name) => fs.readFileSync(path.join(path.dirname(file), name), 'utf8'))
    .join('\n').replace(/<\/?script>/g, '');
  const context = vm.createContext({ console, Intl, Date, setTimeout, clearTimeout });loadClientI18n(context);
  vm.runInContext(source, context, { filename: file });
  return context;
}

test('month navigation clamps month-end and leap-day anchors without skipping a period', () => {
  const context = subject();
  assert.equal(context.shiftAnchor('2026-01-31', 'week', 1), '2026-02-28');
  assert.equal(context.shiftAnchor('2026-03-31', 'day', -1), '2026-02-28');
  assert.equal(context.shiftAnchor('2024-02-29', 'month', 1), '2025-02-28');
});

test('initial UI state selects all businesses and daily view', () => {
  const context = subject();
  assert.equal(typeof context.createInitialState, 'function');
  const state = JSON.parse(JSON.stringify(context.createInitialState('2026-09-10')));
  assert.deepEqual(state, { businessId: 'ALL', range: 'day', anchorDate: '2026-09-10', profitMonth: '2026-09', profitView: 'summary', screen: 'dashboard', loading: false, error: null });
});

test('settings navigation is visible only to owners', () => {
  const context = subject();
  assert.deepEqual(JSON.parse(JSON.stringify(context.navigationForRole('owner'))), ['หน้าหลัก', 'รายการ', 'เงินออม', 'สรุป']);
  assert.deepEqual(JSON.parse(JSON.stringify(context.navigationForRole('member'))), ['หน้าหลัก', 'รายการ', 'เงินออม', 'สรุป']);
});

test('dashboard response status distinguishes loading, failure, empty and ready', () => {
  const context = subject();
  assert.equal(context.dashboardStatus({ loading: true }), 'loading');
  assert.equal(context.dashboardStatus({ loading: false, error: 'x' }), 'error');
  assert.equal(context.dashboardStatus({ loading: false, data: { recent: [] } }), 'empty');
  assert.equal(context.dashboardStatus({ loading: false, data: { recent: [{ id: '1' }] } }), 'ready');
});

test('dashboard loading mode distinguishes initial, switching and refresh requests', () => {
  const context = subject();
  assert.equal(typeof context.dashboardLoadingMode, 'function');
  assert.equal(context.dashboardLoadingMode(false, false), 'initial');
  assert.equal(context.dashboardLoadingMode(true, false), 'switching');
  assert.equal(context.dashboardLoadingMode(true, true), 'refreshing');
});

test('weekly navigation changes the reference month and its period label exposes the complete range', () => {
  const context = subject();
  assert.equal(context.shiftAnchor('2026-08-30', 'week', -1), '2026-07-30');
  assert.equal(context.shiftAnchor('2026-08-30', 'week', 1), '2026-09-30');
  assert.match(context.dashboardPeriodLabel({ range:'week', label:'สิงหาคม 2026', from:'2026-07-27', to:'2026-09-06' }), /2026-07-27.*2026-09-06/);
  assert.equal(context.dashboardPeriodLabel({ range:'day', label:'สิงหาคม 2026' }), 'สิงหาคม 2026');
});

test('dashboard replaces an empty category chart with the Thai empty state', () => {
  const context = subject();
  const elements = {
    'period-label':{}, 'summary-income':{}, 'summary-expense':{}, 'summary-net':{},
    'recent-list':{textContent:'',appendChild(){}}, 'category-empty':{hidden:true}, 'category-chart':{hidden:false}
  };
  context.document = { getElementById(id: keyof typeof elements) { return elements[id]; }, createElement() { return { append(){}, addEventListener(){} }; } };
  context.setStatus = () => {};
  context.renderDashboard({ period:{range:'week',label:'สิงหาคม 2026',from:'2026-07-27',to:'2026-09-06'}, summary:{income:0,expense:0,net:0}, series:[], byCategory:[], recent:[] });
  assert.equal(elements['category-empty'].hidden, false);
  assert.equal(elements['category-chart'].hidden, true);
});

test('dashboard request controller applies only the newest successful response', async () => {
  const context = subject();
  assert.equal(typeof context.createDashboardRequestController, 'function');
  const applied: { result: unknown; params: Partial<DashboardParams> }[] = [];
  const pending: PendingRequest[] = [];
  const controller = context.createDashboardRequestController(function (params: Partial<DashboardParams>) {
    return new Promise(function (resolve, reject) { pending.push({ params, resolve, reject }); });
  }, function (result: unknown, params: Partial<DashboardParams>) {
    applied.push({ result, params });
  }, function () {});

  controller.request({ businessId: 'ALL' });
  controller.request({ businessId: 'household' });
  controller.request({ businessId: 'workshop' });
  pending[1].resolve({ ok: true, data: { id: 'household' } });
  pending[0].resolve({ ok: true, data: { id: 'all' } });
  pending[2].resolve({ ok: true, data: { id: 'farm' } });
  await new Promise(setImmediate);

  assert.deepEqual(JSON.parse(JSON.stringify(applied)), [{ result: { ok: true, data: { id: 'farm' } }, params: { businessId: 'workshop' } }]);
});

test('dashboard request controller discards an obsolete failure', async () => {
  const context = subject();
  assert.equal(typeof context.createDashboardRequestController, 'function');
  const failures: string[] = [];
  const pending: PendingRequest[] = [];
  const controller = context.createDashboardRequestController(function (params: Partial<DashboardParams>) {
    return new Promise(function (resolve, reject) { pending.push({ params, resolve, reject }); });
  }, function () {}, function (error: Error) { failures.push(error.message); });

  controller.request({ businessId: 'ALL' });
  controller.request({ businessId: 'household' });
  pending[0].reject(new Error('old failure'));
  pending[1].reject(new Error('current failure'));
  await new Promise(setImmediate);

  assert.deepEqual(JSON.parse(JSON.stringify(failures)), ['current failure']);
});

test('dashboard scheduler sends only the last rapid selection after its debounce', () => {
  const context = subject();
  assert.equal(typeof context.createDashboardRequestScheduler, 'function');
  const calls: Partial<DashboardParams>[] = [];
  const timers: ((() => void) | null)[] = [];
  const scheduler = context.createDashboardRequestScheduler(function (params: Partial<DashboardParams>) { calls.push(params); }, function (callback: () => void) {
    timers.push(callback); return timers.length - 1;
  }, function (id: number) { timers[id] = null; });

  scheduler.schedule({ businessId: 'ALL' });
  scheduler.schedule({ businessId: 'household' });
  scheduler.schedule({ businessId: 'workshop' });
  timers[2]!();

  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [{ businessId: 'workshop' }]);
});

test('dashboard controller invalidates an in-flight response before a debounced replacement starts', async () => {
  const context = subject();
  const applied: unknown[] = [];
  let resolve: (value: unknown) => void;
  const controller = context.createDashboardRequestController(function () {
    return new Promise(function (done) { resolve = done; });
  }, function (result: unknown) { applied.push(result); }, function () {});

  controller.request({ businessId: 'ALL' });
  controller.invalidate();
  resolve!({ ok: true, data: { id: 'old' } });
  await new Promise(setImmediate);

  assert.deepEqual(JSON.parse(JSON.stringify(applied)), []);
});

test('renderDashboard shows product, category and business without the vendor', () => {
  const context=subject();
  const elements={
    'period-label':{},'summary-income':{},'summary-expense':{},'summary-net':{},
    'recent-list':{textContent:'',children:[] as FakeNode[],appendChild(child: FakeNode){this.children.push(child);}}
  };
  context.document={
    getElementById(id: keyof typeof elements){return elements[id];},
    createElement(tag: string){return{tagName:tag.toUpperCase(),children:[] as FakeNode[],append(){this.children.push(...arguments);},addEventListener(){}};}
  };
  context.setStatus=()=>{};
  context.appState.businessId='ALL';

  context.renderDashboard({
    period:{label:'กันยายน 2026'},summary:{income:0,expense:123.45,net:-123.45},series:[],byCategory:[],
    recent:[{date:'2026-09-13',type:'expense',amount:123.45,productName:'วัตถุดิบ, วัสดุเสริม',categoryNameTh:'อื่นๆ',vendor:'CODEX-LIVE-20260913',businessNameTh:'ครัวเรือน',receiptUrl:'https://drive.google.com/file/d/test/view'}]
  });

  const row=elements['recent-list'].children[0];
  assert.equal(row.children[1].textContent,'วัตถุดิบ, วัสดุเสริม · อื่นๆ · ครัวเรือน');
  const button=row.children.find((child)=>child.tagName==='BUTTON');
  assert.equal(button!.textContent,'ดูใบเสร็จ');
  assert.equal(button!.href,undefined);
});
