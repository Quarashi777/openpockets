import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import '../helpers/playwright-browsers.ts';
import { chromium } from 'playwright';
import { loadClientI18n, clientI18nHtml } from '../helpers/client-i18n.ts';

function subject() {
  const file = path.resolve(import.meta.dirname, '..', '..', 'dist', 'ui', 'charts.html');
  if (!fs.existsSync(file)) return {};
  const context = vm.createContext({});loadClientI18n(context);
  vm.runInContext(fs.readFileSync(file, 'utf8').replace(/<\/?script>/g, ''), context);
  return context;
}

test('cashflow chart keeps labels and two independent series', () => {
  const context = subject();
  assert.equal(typeof context.buildCashflowChartData, 'function');
  const data = JSON.parse(JSON.stringify(context.buildCashflowChartData([{ label:'1',income:100,expense:25 }])));
  assert.deepEqual(data, { labels:['1'], income:[100], expense:[25] });
});

test('category chart keeps eight largest categories and combines the rest', () => {
  const context = subject();
  const rows = Array.from({length:10}, (_, index) => ({ nameTh:`C${index+1}`,businessNameTh:'B',amount:100-index*10 }));
  const data = JSON.parse(JSON.stringify(context.buildCategoryChartData(rows, true)));
  assert.equal(data.labels.length, 9);
  assert.equal(data.labels[0], 'B · C1');
  assert.equal(data.labels[8], 'อื่นๆ');
  assert.equal(data.values[8], 30);
});

test('charts reuse instances with update when their structure is unchanged', () => {
  const context = subject();
  interface FakeChart { canvas: unknown; config: { data: { labels: string[] } }; data: { labels: string[] }; updateCalls: unknown[]; destroyCalls: number; update(mode?: string): void; destroy(): void }
  const created: FakeChart[] = [];
  function Chart(this: FakeChart, canvas: unknown, config: FakeChart['config']) {
    this.canvas = canvas; this.config = config; this.data = config.data; this.updateCalls = []; this.destroyCalls = 0;
    this.update = (mode) => this.updateCalls.push(mode);
    this.destroy = () => { this.destroyCalls += 1; };
    created.push(this);
  }
  context.Chart = Chart;
  context.document = { getElementById(id: string) { return { id }; } };
  const first = { series:[{ label:'A', income:10, expense:5 }], byCategory:[{ nameTh:'อาหาร', businessNameTh:'บ้าน', amount:5 }] };
  const second = { series:[{ label:'B', income:20, expense:8 }], byCategory:[{ nameTh:'อาหาร', businessNameTh:'บ้าน', amount:8 }] };

  context.renderCharts(first, false);
  context.renderCharts(second, false);

  assert.equal(created.length, 2);
  assert.deepEqual(JSON.parse(JSON.stringify(created[0].data.labels)), ['B']);
  assert.equal(created[0].destroyCalls, 0);
  assert.equal(created[0].updateCalls.length, 1);
  assert.equal(created[1].destroyCalls, 0);
  assert.equal(created[1].updateCalls.length, 1);
});

test('cashflow chart options reduce grid noise and limit mobile ticks', () => {
  const context = subject();
  assert.equal(typeof context.buildCashflowChartOptions, 'function');
  const mobile = context.buildCashflowChartOptions(390);
  const desktop = context.buildCashflowChartOptions(1280);
  assert.equal(mobile.scales.x.grid.display, false);
  assert.equal(mobile.scales.y.grid.color, 'rgba(23,48,47,0.08)');
  assert.ok(mobile.scales.x.ticks.maxTicksLimit < desktop.scales.x.ticks.maxTicksLimit);
  assert.equal(mobile.plugins.tooltip.callbacks.label({ dataset: { label: 'รายจ่าย' }, parsed: { y: 1234 } }), 'รายจ่าย: ฿1,234');
});

test('cashflow ticks adapt to the selected comparison period', () => {
  const context = subject();
  const day = context.buildCashflowChartOptions(390, 'day');
  const week = context.buildCashflowChartOptions(390, 'week');
  const month = context.buildCashflowChartOptions(390, 'month');
  assert.equal(day.scales.x.ticks.maxTicksLimit, 8);
  assert.equal(week.scales.x.ticks.maxTicksLimit, 6);
  assert.equal(month.scales.x.ticks.maxTicksLimit, 6);
  assert.equal(day.plugins.tooltip.enabled, true);
});

test('charts render without access to an external CDN', async () => {
  const vendorPath = path.resolve(import.meta.dirname, '..', '..', 'dist', 'ui', 'chartjs.html');
  const vendor = fs.existsSync(vendorPath) ? fs.readFileSync(vendorPath, 'utf8') : '';
  const charts = fs.readFileSync(path.resolve(import.meta.dirname, '..', '..', 'dist', 'ui', 'charts.html'), 'utf8');
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.route('**/*', (route) => route.abort());
    await page.setContent(`
      <div style="width:500px;height:300px"><canvas id="cashflow-chart"></canvas></div>
      <div style="width:500px;height:300px"><canvas id="category-chart"></canvas></div>
      ${vendor}${clientI18nHtml}${charts}
    `);
    await page.evaluate(() => {
      renderCharts(({
        series: [{ label: 'Aug', income: 100, expense: 25 }],
        byCategory: [{ nameTh: 'อาหาร', businessNameTh: 'ครัวเรือน', amount: 25 }]
      // Cast: a partial fixture with only the fields this test reads.
      } as unknown as Parameters<typeof renderCharts>[0]), false);
    });
    await page.waitForFunction(() => {
      const context = (document.getElementById('cashflow-chart')! as HTMLCanvasElement).getContext('2d');
      return Array.from(context!.getImageData(0, 0, context!.canvas.width, context!.canvas.height).data)
        .some((channel, index) => index % 4 === 3 && channel > 0);
    });
    const rendered = await page.evaluate(() => {
      const context = (document.getElementById('cashflow-chart')! as HTMLCanvasElement).getContext('2d');
      return {
        chartAvailable: typeof Chart !== 'undefined',
        hasPaintedPixel: Array.from(context!.getImageData(0, 0, context!.canvas.width, context!.canvas.height).data)
          .some((channel, index) => index % 4 === 3 && channel > 0)
      };
    });
    assert.deepEqual(rendered, { chartAvailable: true, hasPaintedPixel: true });
  } finally {
    await browser.close();
  }
});
