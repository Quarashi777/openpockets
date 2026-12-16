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

test('axis max ignores one salary-sized bar and fits the everyday bars', () => {
  const { cashflowAxisMax } = subject();
  const income = [0, 0, 0, 0, 0, 115000, 0, 0, 0, 0];
  const expense = [500, 1200, 8000, 15000, 300, 0, 2500, 90, 4000, 700];
  assert.equal(cashflowAxisMax(income, expense), 20000);
});

test('axis max stays automatic when no bar stands out', () => {
  const { cashflowAxisMax } = subject();
  assert.equal(cashflowAxisMax([100, 200, 300], [150, 250, 90]), null);
  assert.equal(cashflowAxisMax([10000, 3000, 2900], []), null);
});

test('axis max stays automatic for empty, all-zero and single-value periods', () => {
  const { cashflowAxisMax } = subject();
  assert.equal(cashflowAxisMax([], []), null);
  assert.equal(cashflowAxisMax([0, 0, 0], [0, 0, 0]), null);
  assert.equal(cashflowAxisMax([0, 5000, 0], [0, 0, 0]), null);
});

test('axis max pools income and expense so both are compared on one axis', () => {
  const { cashflowAxisMax } = subject();
  assert.equal(cashflowAxisMax([115000, 0, 0], [1000, 800, 900]), 1500);
});

test('axis max stays automatic when the large values are not a small minority', () => {
  const { cashflowAxisMax } = subject();
  assert.equal(cashflowAxisMax([115000, 100000, 90000], [1000]), null);
});

test('axis max does not cut 2 of 3 bars (yearly workshop: two big bars, one tiny)', () => {
  const { cashflowAxisMax } = subject();
  assert.equal(cashflowAxisMax([80000, 60000], [100]), null);
  assert.equal(cashflowAxisMax([0, 80000, 0], [60000, 0, 100]), null);
});

test('axis max needs more than 3 bars to cut one, and never cuts half or more of them', () => {
  const { cashflowAxisMax } = subject();
  assert.equal(cashflowAxisMax([100000], [100, 90]), null);
  assert.equal(cashflowAxisMax([100000, 90000], [100, 90]), null);
  assert.equal(cashflowAxisMax([100000], [100, 90, 80]), 150);
  assert.equal(cashflowAxisMax([100000, 90000], [100, 90, 80, 70, 60]), 150);
});

test('doughnut merges every "อื่นๆ" category and the leftover slice into one slice', () => {
  const { buildCategoryChartData } = subject();
  const rows = [
    { nameTh: 'อาหาร', businessNameTh: 'ครัวเรือน', amount: 900 },
    { nameTh: 'อื่นๆ', businessNameTh: 'ครัวเรือน', amount: 500 },
    { nameTh: 'อื่นๆ', businessNameTh: 'สตูดิโอ', amount: 300 },
    ...Array.from({ length: 9 }, (_, index) => ({ nameTh: `C${index}`, businessNameTh: 'สตูดิโอ', amount: 100 - index }))
  ];
  const data = json(buildCategoryChartData(rows, true));
  assert.equal(data.labels.filter((label: string) => /อื่นๆ/.test(label)).length, 1, data.labels.join(' | '));
  assert.equal(data.labels[data.labels.length - 1], 'อื่นๆ');
  assert.equal(data.values[data.values.length - 1], 500 + 300 + (93 + 92));
  assert.equal(data.values.reduce((sum: number, value: number) => sum + value, 0), rows.reduce((sum, row) => sum + row.amount, 0));
  assert.equal(new Set(data.labels).size, data.labels.length);
});

test('doughnut with a single business and few categories shows "อื่นๆ" once', () => {
  const { buildCategoryChartData } = subject();
  const data = json(buildCategoryChartData([
    { nameTh: 'อื่นๆ', businessNameTh: 'ครัวเรือน', amount: 50 },
    { nameTh: 'อาหาร', businessNameTh: 'ครัวเรือน', amount: 100 }
  ], false));
  assert.deepEqual(data, { labels: ['อาหาร', 'อื่นๆ'], values: [100, 50] });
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
    await page.evaluate(() => { window.appState = { range: 'month' } as ClientAppState; });
    await callback(page);
  } finally {
    await browser.close();
  }
}

const SALARY_MONTH = {
  series: Array.from({ length: 12 }, (_, index) => ({ label: String(index + 1), income: index === 5 ? 115000 : 0, expense: [500, 1200, 8000, 15000, 300, 0, 2500, 90, 4000, 700, 0, 1000][index] })),
  byCategory: [{ nameTh: 'อาหาร', businessNameTh: 'ครัวเรือน', amount: 25 }]
};

for (const width of [375, 1280]) {
  test(`a salary-sized bar is cut at the top with its amount labelled, tooltips keep the real amount (${width}px)`, async () => {
    await withChart(width, async (page) => {
      // Cast: a partial fixture with only the fields this test reads.
      await page.evaluate((data) => { renderCharts((data as unknown as Parameters<typeof renderCharts>[0]), false); }, SALARY_MONTH);
      const result = await page.evaluate(() => {
        const chart = Chart.getChart('cashflow-chart');
        chart!.draw();
        return {
          max: chart!.scales.y.max,
          data: chart!.data.datasets[0].data[5],
          // Called with only the fields the app's label callback reads.
          // Cast: Chart.js types the callback with its full tooltip context; the test calls it with a minimal item.
          tooltip: (chart!.options.plugins!.tooltip!.callbacks!.label as unknown as (item: object) => string)({ dataset: { label: 'รายรับ' }, parsed: { y: chart!.data.datasets[0].data[5] } }),
          markers: chart!.clippedBarMarkers
        };
      });
      assert.equal(result.max, 20000);
      assert.equal(result.data, 115000);
      assert.equal(result.tooltip, 'รายรับ: ฿115,000');
      assert.equal(result.markers.length, 1);
      assert.equal(result.markers[0].text, width <= 480 ? '฿115k' : '฿115,000');
      assert.ok(result.markers[0].x > 0 && result.markers[0].y! >= 0, JSON.stringify(result.markers[0]));
    });
  });
}

test('without a standout bar the axis stays automatic and no bar is marked', async () => {
  await withChart(1280, async (page) => {
    await page.evaluate(() => {
      renderCharts({ series: [{ label: '1', income: 1000, expense: 800 }, { label: '2', income: 0, expense: 900 }, { label: '3', income: 500, expense: 700 }], byCategory: [] }, false);
    });
    const result = await page.evaluate(() => {
      const chart = Chart.getChart('cashflow-chart');
      chart!.draw();
      return { configured: chart!.options.scales!.y!.max, markers: chart!.clippedBarMarkers };
    });
    assert.equal(result.configured, undefined);
    assert.equal(result.markers.length, 0);
  });
});

test('yearly chart with 2 of 3 bars large cuts no bar and scales to the largest bar', async () => {
  await withChart(1280, async (page) => {
    await page.evaluate(() => {
      renderCharts({ series: [{ label: 'a', income: 80000, expense: 60000 }, { label: 'b', income: 0, expense: 100 }, { label: 'c', income: 0, expense: 0 }], byCategory: [] }, false);
    });
    const result = await page.evaluate(() => {
      const chart = Chart.getChart('cashflow-chart');
      chart!.draw();
      return { configured: chart!.options.scales!.y!.max, top: chart!.scales.y.max, markers: chart!.clippedBarMarkers };
    });
    assert.equal(result.configured, undefined);
    assert.ok(result.top >= 80000, String(result.top));
    assert.equal(result.markers.length, 0);
  });
});

test('switching from a salary period to a flat period resets the axis', async () => {
  await withChart(1280, async (page) => {
    // Cast: a partial fixture with only the fields this test reads.
    await page.evaluate((data) => { renderCharts((data as unknown as Parameters<typeof renderCharts>[0]), false); }, SALARY_MONTH);
    await page.evaluate(() => {
      renderCharts({ series: [{ label: '1', income: 1000, expense: 800 }, { label: '2', income: 0, expense: 900 }], byCategory: [] }, false);
    });
    const result = await page.evaluate(() => {
      const chart = Chart.getChart('cashflow-chart');
      chart!.draw();
      return { configured: chart!.options.scales!.y!.max, markers: chart!.clippedBarMarkers.length };
    });
    assert.equal(result.configured, undefined);
    assert.equal(result.markers, 0);
  });
});

test('two clipped bars on the same day get non-overlapping labels', async () => {
  await withChart(375, async (page) => {
    await page.evaluate(() => {
      renderCharts({ series: [
        { label: '1', income: 0, expense: 500 }, { label: '2', income: 0, expense: 900 }, { label: '3', income: 120000, expense: 95000 },
        { label: '4', income: 0, expense: 700 }, { label: '5', income: 0, expense: 800 }, { label: '6', income: 0, expense: 600 }
      ], byCategory: [] }, false);
    });
    const markers = await page.evaluate(() => { const chart = Chart.getChart('cashflow-chart'); chart!.draw(); return chart!.clippedBarMarkers; });
    assert.equal(markers.length, 2);
    assert.notEqual(markers[0].y, markers[1].y);
  });
});
