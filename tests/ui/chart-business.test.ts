import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import '../helpers/playwright-browsers.ts';
import { chromium } from 'playwright';
import { openApp } from '../helpers/live-page.ts';
import type { Page } from 'playwright';
import { loadClientI18n, clientI18nHtml } from '../helpers/client-i18n.ts';

const ui = path.resolve(import.meta.dirname, '..', '..', 'dist', 'ui');
function subject() {
  const context = vm.createContext({});loadClientI18n(context);
  vm.runInContext(fs.readFileSync(path.join(ui, 'charts.html'), 'utf8').replace(/<\/?script>/g, ''), context);
  return context;
}
const json = <T>(value: T): T => JSON.parse(JSON.stringify(value));

test('daily axis is fixed only for ALL and the first business in tab order', () => {
  const context = subject();
  const { cashflowAxisMaxFor } = context;
  const small = [0, 900, 500, 0, 300];
  assert.equal(cashflowAxisMaxFor('day', small, [200, 0, 250], 'household'), null, 'before the business list is loaded only ALL is fixed');
  context.bootstrapData = { businesses: [{ id: 'household' }, { id: 'workshop' }, { id: 'studio' }] };
  assert.equal(cashflowAxisMaxFor('day', small, [200, 0, 250], 'ALL'), 10000);
  assert.equal(cashflowAxisMaxFor('day', small, [200, 0, 250], 'household'), 10000);
  assert.equal(cashflowAxisMaxFor('day', small, [200, 0, 250], 'workshop'), null, 'automatic when nothing stands out');
  assert.equal(cashflowAxisMaxFor('day', small, [200, 0, 250], 'studio'), null);
  assert.equal(cashflowAxisMaxFor('day', small, [200, 0, 250]), 10000, 'no business given means ทั้งหมด');
  context.bootstrapData = { businesses: [{ id: 'workshop' }, { id: 'household' }] };
  assert.equal(cashflowAxisMaxFor('day', small, [200, 0, 250], 'workshop'), 10000, 'the first tab keeps the fixed axis whatever its id');
  assert.equal(cashflowAxisMaxFor('day', small, [200, 0, 250], 'household'), null);
});

test('automatic daily axis for other businesses still cuts a real outlier (PR 18 rule)', () => {
  const { cashflowAxisMaxFor, cashflowAxisMax } = subject();
  const income = [0, 0, 0, 0, 0, 115000, 0, 0, 0, 0];
  const expense = [500, 1200, 8000, 15000, 300, 0, 2500, 90, 4000, 700];
  assert.equal(cashflowAxisMaxFor('day', income, expense, 'shop'), cashflowAxisMax(income, expense));
  assert.equal(cashflowAxisMaxFor('day', income, expense, 'shop'), 20000);
});

test('weekly and monthly axes ignore the business', () => {
  const { cashflowAxisMaxFor, cashflowAxisMax } = subject();
  const income = [0, 0, 0, 0, 0, 115000, 0, 0, 0, 0];
  const expense = [500, 1200, 8000, 15000, 300, 0, 2500, 90, 4000, 700];
  for (const range of ['week', 'month']) {
    for (const business of ['ALL', 'household', 'workshop', 'studio']) assert.equal(cashflowAxisMaxFor(range, income, expense, business), cashflowAxisMax(income, expense), `${range} ${business}`);
  }
});

test('business colours follow creation order, archived businesses included, so archiving keeps every colour', () => {
  const context = subject();
  const { businessColor, BUSINESS_PALETTE } = context;
  const palette = json(BUSINESS_PALETTE);
  const order = ['household', 'workshop', 'shop', 'studio'];
  context.bootstrapData = { businessOrder: order, businesses: order.map((id) => ({ id })) };
  const before = order.map(businessColor);
  assert.equal(new Set(before).size, 4);
  assert.deepEqual(before, palette.slice(0, 4));
  assert.equal(businessColor('household'), businessColor('household'));

  context.bootstrapData = { businessOrder: order, businesses: ['household', 'shop', 'studio'].map((id) => ({ id })) };
  assert.deepEqual(order.map(businessColor), before, 'archiving workshop changes no colour, its own included');

  context.bootstrapData = { businessOrder: order.concat('kiosk'), businesses: order.concat('kiosk').map((id) => ({ id })) };
  assert.deepEqual(order.map(businessColor), before, 'a new business changes no existing colour');
  assert.equal(businessColor('kiosk'), palette[4]);

  assert.match(businessColor('some_new_business'), /^#[0-9a-f]{6}$/i);
  assert.equal(businessColor('some_new_business'), businessColor('some_new_business'));
});

test('business doughnut data sums expense per business and sorts largest first', () => {
  const { buildBusinessChartData, businessColor } = subject();
  const rows = [
    { businessId: 'workshop', businessNameTh: 'งานฝีมือ', nameTh: 'อาหาร', amount: 300 },
    { businessId: 'household', businessNameTh: 'ครัวเรือน', nameTh: 'อาหาร', amount: 1000 },
    { businessId: 'household', businessNameTh: 'ครัวเรือน', nameTh: 'อื่นๆ', amount: 500 },
    { businessId: 'studio', businessNameTh: 'สตูดิโอ', nameTh: 'ค่าส่ง', amount: 200 },
    { businessId: 'workshop', businessNameTh: 'งานฝีมือ', nameTh: 'ยา', amount: 100 }
  ];
  const data = json(buildBusinessChartData(rows));
  assert.deepEqual(data.labels, ['ครัวเรือน', 'งานฝีมือ', 'สตูดิโอ']);
  assert.deepEqual(data.values, [1500, 400, 200]);
  assert.deepEqual(data.colors, [businessColor('household'), businessColor('workshop'), businessColor('studio')]);
});

test('label placement uses at most two rows, biggest amounts first, and drops the rest', () => {
  const { placeClippedLabels_ } = subject();
  const items = [
    { center: 100, half: 30, amount: 20000 }, { center: 110, half: 30, amount: 90000 }, { center: 120, half: 30, amount: 15000 },
    { center: 130, half: 30, amount: 50000 }, { center: 400, half: 30, amount: 12000 }
  ];
  const rows = json(placeClippedLabels_(items, 2, 2));
  assert.equal(rows[1], 0, 'the biggest amount takes the first row');
  assert.equal(rows[3], 1, 'the next biggest takes the second row');
  assert.equal(rows[0], -1);
  assert.equal(rows[2], -1);
  assert.equal(rows[4], 0, 'a label far from the others fits the first row');
  assert.ok(rows.every((row: number) => row < 2));
  assert.deepEqual(json(placeClippedLabels_(items.slice(0, 1), 2, 2)), [0]);
  assert.deepEqual(json(placeClippedLabels_([], 2, 2)), []);
});

async function withChart(width: number, callback: (page: Page) => Promise<void>) {
  const vendor = fs.readFileSync(path.join(ui, 'chartjs.html'), 'utf8');
  const charts = fs.readFileSync(path.join(ui, 'charts.html'), 'utf8');
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width, height: 800 } });
    page.setDefaultTimeout(5000);
    await page.route('**/*', (route) => route.abort());
    await page.setContent(`<h2 id="category-chart-title">สัดส่วนรายจ่ายตามหมวดหมู่</h2><div style="width:${width - 20}px;height:300px"><canvas id="cashflow-chart"></canvas></div><div style="width:${width - 20}px;height:300px"><canvas id="category-chart"></canvas></div>${vendor}${clientI18nHtml}${charts}`);
    await callback(page);
  } finally {
    await browser.close();
  }
}

/** One bar of the cashflow chart, as renderCharts takes it. */
interface Bucket { label: string; income: number; expense: number }
type ChartState = { range: string; businessId: string };

const bars = (overrides: Record<number, Partial<Bucket>> = {}) => Array.from({ length: 31 }, (_, index) => Object.assign({ label: String(index + 1), income: 0, expense: [300, 1200, 800, 4500, 150, 0, 2500][index % 7] }, overrides[index] || {}));
const byCategory = [
  { businessId: 'household', businessNameTh: 'ครัวเรือน', nameTh: 'อาหาร', amount: 900 },
  { businessId: 'household', businessNameTh: 'ครัวเรือน', nameTh: 'ของใช้', amount: 400 },
  { businessId: 'workshop', businessNameTh: 'งานฝีมือ', nameTh: 'วัตถุดิบ', amount: 600 },
  { businessId: 'studio', businessNameTh: 'สตูดิโอ', nameTh: 'ค่าส่ง', amount: 200 }
];
// Cast: a partial fixture with only the fields this test reads.
const render = (page: Page, state: ChartState, series: Bucket[]) => page.evaluate(([appStateValue, data]: [ChartState, { series: Bucket[]; byCategory: typeof byCategory }]) => { window.appState = appStateValue as ClientAppState; renderCharts((data as unknown as Parameters<typeof renderCharts>[0]), appStateValue.businessId === 'ALL'); }, [state, { series, byCategory }] as [ChartState, { series: Bucket[]; byCategory: typeof byCategory }]);

test('only ทั้งหมด in the yearly view shows the doughnut by business; every other combination stays by category', async () => {
  await withChart(1280, async (page) => {
    const read = () => page.evaluate(() => { const chart = Chart.getChart('category-chart'); return { labels: chart!.data.labels, colors: chart!.data.datasets[0].backgroundColor, title: document.getElementById('category-chart-title')!.textContent }; });
    await render(page, { range: 'month', businessId: 'ALL' }, bars());
    const yearly = await read();
    assert.deepEqual(yearly.labels, ['ครัวเรือน', 'งานฝีมือ', 'สตูดิโอ']);
    assert.equal(yearly.title, 'สัดส่วนรายจ่ายตามบัญชี');
    const expected = await page.evaluate(() => ['household', 'workshop', 'studio'].map(businessColor));
    assert.deepEqual(yearly.colors, expected);

    for (const state of [{ range: 'day', businessId: 'ALL' }, { range: 'week', businessId: 'ALL' }, { range: 'month', businessId: 'household' }, { range: 'month', businessId: 'workshop' }, { range: 'day', businessId: 'household' }]) {
      await render(page, state, bars());
      const other = await read();
      assert.equal(other.title, 'สัดส่วนรายจ่ายตามหมวดหมู่', JSON.stringify(state));
      assert.ok(other.labels!.some((label) => /อาหาร|ของใช้|ค่าส่ง/.test(label as string)), JSON.stringify(state) + ' ' + other.labels!.join('|'));
      assert.ok(!other.labels!.includes('งานฝีมือ'), JSON.stringify(state));
    }
  });
});

test('a business with small amounts scales to itself on the daily chart while ครัวเรือน keeps the fixed axis', async () => {
  await withChart(1280, async (page) => {
    // Cast: a partial fixture with only the fields this test reads.
    await page.evaluate(() => { window.bootstrapData = ({ businesses: [{ id: 'household' }, { id: 'workshop' }, { id: 'studio' }] } as unknown as typeof bootstrapData); });
    const small = Array.from({ length: 31 }, (_, index) => ({ label: String(index + 1), income: index === 4 ? 700 : 0, expense: index % 5 === 0 ? 300 : 0 }));
    await render(page, { range: 'day', businessId: 'studio' }, small);
    const studio = await page.evaluate(() => { const chart = Chart.getChart('cashflow-chart'); chart!.stop(); chart!.update('none'); return { configured: chart!.options.scales!.y!.max, max: chart!.scales.y.max }; });
    assert.equal(studio.configured, undefined);
    assert.ok(studio.max < 10000, `automatic axis, got ${studio.max}`);
    await render(page, { range: 'day', businessId: 'household' }, small);
    const household = await page.evaluate(() => { const chart = Chart.getChart('cashflow-chart'); chart!.stop(); chart!.update('none'); return chart!.scales.y.max; });
    assert.equal(household, 10000);
    await render(page, { range: 'day', businessId: 'workshop' }, small);
    const switchedBack = await page.evaluate(() => { const chart = Chart.getChart('cashflow-chart'); chart!.stop(); chart!.update('none'); return { configured: chart!.options.scales!.y!.max, step: (chart!.options.scales!.y!.ticks as { stepSize?: number }).stepSize }; });
    assert.equal(switchedBack.configured, undefined);
    assert.equal(switchedBack.step, undefined);
  });
});

for (const width of [1280, 390]) {
  test(`cut bars use at most two label rows; the rest show only a ▲ and keep their real amount in the tooltip (${width}px)`, async () => {
    await withChart(width, async (page) => {
      const overrides: Record<number, Partial<Bucket>> = {};
      [4, 5, 6, 7, 8, 9, 10].forEach((index) => { overrides[index] = { income: 20000 + index * 1111, expense: 12000 + index * 777 }; });
      await render(page, { range: 'day', businessId: 'ALL' }, bars(overrides));
      const result = await page.evaluate(() => {
        const chart = Chart.getChart('cashflow-chart');
        chart!.stop(); chart!.update('none'); chart!.draw();
        // Called with only the fields the app's label callback reads.
        // Cast: Chart.js types the callback with its full tooltip context; the test calls it with a minimal item.
        const tooltip = chart!.options.plugins!.tooltip!.callbacks!.label as unknown as (item: object) => string;
        return { markers: chart!.clippedBarMarkers, top: chart!.chartArea.top, tooltips: chart!.clippedBarMarkers.map((marker) => tooltip!({ dataset: { label: 'x' }, parsed: { y: marker.amount } })) };
      });
      assert.equal(result.markers.length, 14);
      const labelled = result.markers.filter((marker) => marker.label);
      const triangles = result.markers.filter((marker) => !marker.label);
      assert.ok(labelled.length >= 2 && triangles.length >= 1, `${labelled.length} labelled, ${triangles.length} triangle-only`);
      assert.ok(new Set(labelled.map((marker) => marker.y)).size <= 2, 'at most two rows');
      assert.ok(triangles.every((marker) => marker.text === '' && marker.triangle === true));
      const size = Number(labelled[0].font.match(/(\d+)px/)![1]);
      assert.ok(result.top <= 16 + size + (size + 3) + 1, `plot starts ${result.top}px from the top, two rows at most`);
      for (const marker of labelled) assert.ok(marker.y! - size >= 0, 'label inside the canvas');
      for (const left of labelled) for (const right of labelled) {
        if (left !== right && Math.abs(left.center - right.center) < left.half + right.half) assert.notEqual(left.y, right.y, 'overlapping labels share no row');
      }
      for (const dropped of triangles) {
        for (const row of [0, 1]) {
          assert.ok(labelled.some((kept) => kept.row === row && Math.abs(kept.center - dropped.labelCenter!) < kept.half + dropped.labelHalf + 2 && kept.amount >= dropped.amount), `a dropped ${dropped.amount} bar is blocked on row ${row} only by bigger amounts`);
        }
      }
      assert.ok(result.tooltips.every((text) => /^x: ฿[\d,]+(\.\d\d)?$/.test(text)));
    });
  });
}

test('with one or two cut bars the chart top stays as low as before', async () => {
  await withChart(1280, async (page) => {
    await render(page, { range: 'day', businessId: 'ALL' }, bars({ 5: { income: 114804 } }));
    const one = await page.evaluate(() => { const chart = Chart.getChart('cashflow-chart'); chart!.stop(); chart!.update('none'); chart!.draw(); return { top: chart!.chartArea.top, markers: chart!.clippedBarMarkers.length, labelled: chart!.clippedBarMarkers.filter((marker) => marker.label).length }; });
    assert.equal(one.markers, 1);
    assert.equal(one.labelled, 1);
    assert.ok(one.top <= 16 + 13 + 1, `one row only, got ${one.top}`);
  });
});

test('business tabs carry the same colour dot as the business doughnut', async () => {
  const { page, browser } = await openApp();
  try {
    const result = await page.evaluate(() => Array.from(document.querySelectorAll('#business-tabs button')).map((button) => {
      const dot = button.querySelector('.business-dot');
      return { text: button.textContent, dot: dot ? getComputedStyle(dot).backgroundColor : null, expected: dot ? (() => { const probe = document.createElement('i'); probe.style.color = businessColor(bootstrapData!.businesses.find((item: { nameTh: string }) => item.nameTh === button.textContent)!.id); document.body.appendChild(probe); const value = getComputedStyle(probe).color; probe.remove(); return value; })() : null };
    }));
    assert.equal(result[0].text, 'ทั้งหมด');
    assert.equal(result[0].dot, null);
    for (const tab of result.slice(1)) assert.equal(tab.dot, tab.expected, tab.text);
    assert.equal(new Set(result.slice(1).map((tab) => tab.dot)).size, result.length - 1, 'every business has its own colour');
  } finally {
    await browser.close();
  }
});
