import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import '../helpers/playwright-browsers.ts';
import { chromium } from 'playwright';
import type { Page } from 'playwright';
import { loadClientI18n, clientI18nHtml } from '../helpers/client-i18n.ts';

const ui = path.resolve(import.meta.dirname, '..', '..', 'dist', 'ui');
function subject() {
  const context = vm.createContext({});loadClientI18n(context);
  vm.runInContext(fs.readFileSync(path.join(ui, 'charts.html'), 'utf8').replace(/<\/?script>/g, ''), context);
  return context;
}
const json = <T>(value: T): T => JSON.parse(JSON.stringify(value));

test('daily axis max is the fixed constant whatever the data looks like', () => {
  const { cashflowAxisMaxFor, DAILY_AXIS_MAX } = subject();
  assert.equal(DAILY_AXIS_MAX, 10000);
  assert.equal(cashflowAxisMaxFor('day', [100, 200], [300, 50]), 10000, 'no bar above the limit');
  assert.equal(cashflowAxisMaxFor('day', [], []), 10000, 'empty');
  assert.equal(cashflowAxisMaxFor('day', [0, 0], [0, 0]), 10000, 'all zero');
  assert.equal(cashflowAxisMaxFor('day', [115000, 0, 0], [500, 800, 900]), 10000, 'one above');
  assert.equal(cashflowAxisMaxFor('day', [115000, 100000, 90000], [20000, 30000]), 10000, 'many above');
  assert.equal(cashflowAxisMaxFor('day', [11000, 12000], [13000, 14000]), 10000, 'all above');
  assert.equal(cashflowAxisMaxFor('day', [9000], [10000]), 10000, 'exactly at the limit');
});

test('weekly and monthly axes keep the automatic outlier rule', () => {
  const { cashflowAxisMaxFor, cashflowAxisMax } = subject();
  const income = [0, 0, 0, 0, 0, 115000, 0, 0, 0, 0];
  const expense = [500, 1200, 8000, 15000, 300, 0, 2500, 90, 4000, 700];
  for (const range of ['week', 'month']) {
    assert.equal(cashflowAxisMaxFor(range, income, expense), 20000, range);
    assert.equal(cashflowAxisMaxFor(range, income, expense), cashflowAxisMax(income, expense));
    assert.equal(cashflowAxisMaxFor(range, [100, 200, 300], [150, 250, 90]), null, range);
  }
});

test('daily options use 2,000 steps; weekly and monthly options do not force steps', () => {
  const { buildCashflowChartOptions } = subject();
  const day = buildCashflowChartOptions(1280, 'day', 10000);
  assert.equal(day.scales.y.max, 10000);
  assert.equal(day.scales.y.ticks.stepSize, 2000);
  const week = buildCashflowChartOptions(1280, 'week', null);
  assert.equal(week.scales.y.max, undefined);
  assert.equal(week.scales.y.ticks.stepSize, undefined);
});

test('doughnut keeps the eight largest categories and merges the rest into one slice', () => {
  const { buildCategoryChartData } = subject();
  const rows = Array.from({ length: 11 }, (_, index) => ({ nameTh: `C${index + 1}`, businessNameTh: 'B', amount: 110 - index * 10 }));
  rows.push({ nameTh: 'อื่นๆ', businessNameTh: 'B', amount: 5 });
  const data = json(buildCategoryChartData(rows, false));
  assert.equal(data.labels.length, 9);
  assert.deepEqual(data.labels.slice(0, 8), ['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8']);
  assert.equal(data.labels[8], 'อื่นๆ');
  assert.equal(data.values[8], 30 + 20 + 10 + 5);
});

test('doughnut slices get distinct colours and the merged slice is grey', async () => {
  const vendor = fs.readFileSync(path.join(ui, 'chartjs.html'), 'utf8');
  const charts = fs.readFileSync(path.join(ui, 'charts.html'), 'utf8');
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.setDefaultTimeout(5000);
    await page.route('**/*', (route) => route.abort());
    await page.setContent(`<div style="width:600px;height:300px"><canvas id="cashflow-chart"></canvas></div><div style="width:600px;height:300px"><canvas id="category-chart"></canvas></div>${vendor}${clientI18nHtml}${charts}`);
    const colours = await page.evaluate(() => {
      // Cast: a partial fixture with only the fields this test reads.
      renderCharts(({ series: [{ label: '1', income: 1, expense: 1 }], byCategory: Array.from({ length: 12 }, (_, index) => ({ nameTh: 'C' + index, businessNameTh: 'B', amount: 100 - index })) } as unknown as Parameters<typeof renderCharts>[0]), false);
      const chart = Chart.getChart('category-chart');
      return { labels: chart!.data.labels, colours: chart!.data.datasets[0].backgroundColor as string[] };
    });
    assert.equal(colours.labels!.length, 9);
    assert.equal(new Set(colours.colours!.slice(0, 8)).size, 8, 'the eight named slices are distinguishable');
    assert.equal(colours.colours![8], '#8b9a96');
  } finally {
    await browser.close();
  }
});

async function withChart(width: number, callback: (page: Page) => Promise<void>) {
  const vendor = fs.readFileSync(path.join(ui, 'chartjs.html'), 'utf8');
  const charts = fs.readFileSync(path.join(ui, 'charts.html'), 'utf8');
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width, height: 800 } });
    page.setDefaultTimeout(5000);
    await page.route('**/*', (route) => route.abort());
    await page.setContent(`<div style="width:${width - 20}px;height:300px"><canvas id="cashflow-chart"></canvas></div><div style="width:${width - 20}px;height:300px"><canvas id="category-chart"></canvas></div>${vendor}${clientI18nHtml}${charts}`);
    await callback(page);
  } finally {
    await browser.close();
  }
}

/** One bar of the cashflow chart, as renderCharts takes it. */
interface Bucket { label: string; income: number; expense: number }

function daily(overrides: Record<number, Partial<Bucket>>) {
  return Array.from({ length: 31 }, (_, index) => Object.assign({ label: String(index + 1), income: 0, expense: [300, 1200, 800, 4500, 150, 0, 2500][index % 7] }, overrides[index] || {}));
}

const renderDaily = (series: Bucket[]) => ({ series, byCategory: [] });
const readChart = (page: Page) => page.evaluate(() => {
  const chart = Chart.getChart('cashflow-chart');
  chart!.stop(); chart!.update('none'); chart!.draw();
  return { max: chart!.scales.y.max, ticks: chart!.scales.y.ticks.map((tick) => tick.value), top: chart!.chartArea.top, markers: chart!.clippedBarMarkers, width: chart!.width };
});

for (const width of [1280, 390, 360]) {
  test(`daily chart (${width}px): no bar above 10,000 means a fixed 10,000 axis with no markers`, async () => {
    await withChart(width, async (page) => {
      await page.evaluate((data) => { window.appState = { range: 'day' } as ClientAppState; renderCharts(data, false); }, renderDaily(daily({ 5: { income: 1500 }, 9: { income: 9800 } })));
      const result = await readChart(page);
      assert.equal(result.max, 10000);
      assert.deepEqual(result.ticks, [0, 2000, 4000, 6000, 8000, 10000]);
      assert.equal(result.markers.length, 0);
    });
  });

  test(`daily chart (${width}px): one bar above 10,000 is cut and labelled with its real amount`, async () => {
    await withChart(width, async (page) => {
      await page.evaluate((data) => { window.appState = { range: 'day' } as ClientAppState; renderCharts(data, false); }, renderDaily(daily({ 5: { income: 114804 } })));
      const result = await readChart(page);
      assert.equal(result.max, 10000);
      assert.equal(result.markers.length, 1);
      assert.match(result.markers[0].text!, width <= 480 ? /^฿114\.8k$/ : /^฿114,804$/);
      assert.equal(result.markers[0].font, width <= 480 ? '700 11px' : '700 13px');
      assert.ok(result.markers[0].y! - 13 >= 0, 'label stays inside the canvas');
    });
  });

  test(`daily chart (${width}px): every bar above 10,000 is cut and marked`, async () => {
    await withChart(width, async (page) => {
      const series = Array.from({ length: 31 }, (_, index) => ({ label: String(index + 1), income: 15000 + index * 500, expense: 0 }));
      await page.evaluate((data) => { window.appState = { range: 'day' } as ClientAppState; renderCharts(data, false); }, renderDaily(series));
      const result = await readChart(page);
      assert.equal(result.max, 10000);
      assert.equal(result.markers.length, 31);
    });
  });
}

test('daily tooltips keep the real amount of a cut bar', async () => {
  await withChart(1280, async (page) => {
    await page.evaluate((data) => { window.appState = { range: 'day' } as ClientAppState; renderCharts(data, false); }, renderDaily(daily({ 5: { income: 114804 } })));
    const text = await page.evaluate(() => {
      const chart = Chart.getChart('cashflow-chart');
      // Called with only the fields the app's label callback reads.
      // Cast: Chart.js types the callback with its full tooltip context; the test calls it with a minimal item.
      return (chart!.options.plugins!.tooltip!.callbacks!.label as unknown as (item: object) => string)({ dataset: { label: 'รายรับ' }, parsed: { y: chart!.data.datasets[0].data[5] } });
    });
    assert.equal(text, 'รายรับ: ฿114,804');
  });
});

test('weekly and monthly charts still use the automatic outlier rule on a real chart', async () => {
  await withChart(1280, async (page) => {
    for (const range of ['week', 'month']) {
      // Cast: a partial fixture with only the fields this test reads.
      await page.evaluate(([name, data]: [string, ReturnType<typeof renderDaily>]) => { window.appState = ({ range: name } as unknown as typeof window.appState); renderCharts(data, false); }, [range, renderDaily(Array.from({ length: 12 }, (_, index) => ({ label: String(index + 1), income: index === 5 ? 115000 : 0, expense: [500, 1200, 8000, 15000, 300, 0, 2500, 90, 4000, 700, 0, 1000][index] })))] as [string, ReturnType<typeof renderDaily>]);
      const result = await readChart(page);
      assert.equal(result.max, 20000, range);
      assert.equal(result.markers.length, 1, range);
    }
  });
});

test('switching from day to week resets the fixed axis and its ticks', async () => {
  await withChart(1280, async (page) => {
    const flat = renderDaily(Array.from({ length: 6 }, (_, index) => ({ label: String(index), income: 100 * index, expense: 50 * index })));
    await page.evaluate((data) => { window.appState = { range: 'day' } as ClientAppState; renderCharts(data, false); }, flat);
    await page.evaluate((data) => { window.appState = { range: 'week' } as ClientAppState; renderCharts(data, false); }, flat);
    const result = await page.evaluate(() => { const chart = Chart.getChart('cashflow-chart'); return { max: chart!.options.scales!.y!.max, step: (chart!.options.scales!.y!.ticks as { stepSize?: number }).stepSize }; });
    assert.equal(result.max, undefined);
    assert.equal(result.step, undefined);
  });
});

test('legend row estimate wraps narrower charts onto more rows and never returns zero', () => {
  const { estimateLegendRows_ } = subject();
  const labels = Array.from({ length: 9 }, () => 'x');
  const measure = () => 100;
  assert.equal(estimateLegendRows_([], 300, measure), 1);
  assert.equal(estimateLegendRows_(labels, 330, measure), 5);
  assert.equal(estimateLegendRows_(labels, 1000, measure), 2);
  assert.equal(estimateLegendRows_(labels, 50, measure), 9, 'an item wider than the chart still gets its own row');
});

test('a cut bar with cents shows two decimals like the rest of the app', async () => {
  await withChart(1280, async (page) => {
    await page.evaluate((data) => { window.appState = { range: 'day' } as ClientAppState; renderCharts(data, false); }, renderDaily(daily({ 5: { income: 15481.5 }, 8: { expense: 114804 } })));
    const result = await readChart(page);
    assert.deepEqual(result.markers.map((marker) => marker.text), ['฿15,481.50', '฿114,804']);
  });
});
