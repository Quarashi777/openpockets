function buildCashflowChartData(series: Dashboard["series"]) {
  return {
    labels: series.map(function (item) { return localizeMonthShort(item.label); }),
    income: series.map(function (item) { return Number(item.income); }),
    expense: series.map(function (item) { return Number(item.expense); })
  };
}

var OTHER_CATEGORY_LABEL = 'อื่นๆ';
var DOUGHNUT_VISIBLE_CATEGORIES = 8;
var DOUGHNUT_COLORS = ['#123c3a', '#16866b', '#e3a11a', '#5e8091', '#a26945', '#6f6ca8', '#3f9ac9', '#c9709a'];
var DOUGHNUT_OTHER_COLOR = '#8b9a96';
var DOUGHNUT_LEGEND_ROW_HEIGHT = 25;
// Daily bars always use this axis top; taller bars are cut and labelled. Change it here only.
var DAILY_AXIS_MAX = 10000;
var DAILY_AXIS_STEP = 2000;
// Business colours, shared by the by-business doughnut and the business tabs. Each business takes the next colour in creation order (bootstrapData.businessOrder, archived businesses included), so archiving never recolours the others.
var BUSINESS_PALETTE: string[] = ['#123c3a', '#e3a11a', '#c9709a', '#6f6ca8', '#3f9ac9', '#a26945', '#5e8091', '#16866b'];
var CLIPPED_LABEL_MAX_ROWS = 2;
// Outlier cutting needs more than this many bars with a value; with fewer, every bar sets the axis.
var OUTLIER_MIN_BARS = 3;

function businessesInOrder_(): Bootstrap['businesses'] {
  return typeof bootstrapData === 'undefined' || !bootstrapData || !bootstrapData.businesses ? [] : bootstrapData.businesses;
}

// Ids that are not in the creation order get a stable fallback colour.
function businessColor(id: string) {
  const order = typeof bootstrapData === 'undefined' || !bootstrapData || !bootstrapData.businessOrder ? [] : bootstrapData.businessOrder;
  const index = order.indexOf(id);
  if (index >= 0) return BUSINESS_PALETTE[index % BUSINESS_PALETTE.length];
  let hash = 0;
  String(id).split('').forEach(function (character) { hash += character.charCodeAt(0); });
  return BUSINESS_PALETTE[hash % BUSINESS_PALETTE.length];
}

// Daily bars use the fixed axis for 'ALL' (ทั้งหมด) and the first business in tab order. Every other business scales to its own amounts.
function usesFixedDailyAxis_(businessId: string): boolean {
  const id = businessId || 'ALL';
  if (id === 'ALL') return true;
  const businesses = businessesInOrder_();
  return businesses.length > 0 && businesses[0].id === id;
}

// Doughnut by business (ทั้งหมด in the yearly view only): one slice per business, sized by its expenses.
function buildBusinessChartData(rows: Dashboard["byCategory"]) {
  const groups: { id: string; label: string; amount: number }[] = [];
  const byId: Record<string, { id: string; label: string; amount: number }> = {};
  rows.forEach(function (item) {
    if (!byId[item.businessId]) { byId[item.businessId] = { id: item.businessId, label: localName(item.businessNameTh, item.businessNameEn), amount: 0 }; groups.push(byId[item.businessId]); }
    byId[item.businessId].amount += Number(item.amount);
  });
  groups.sort(function (left, right) { return right.amount - left.amount; });
  return {
    labels: groups.map(function (item) { return item.label; }),
    values: groups.map(function (item) { return item.amount; }),
    colors: groups.map(function (item) { return businessColor(item.id); })
  };
}

function doughnutByBusiness_(range: string, businessId: string) {
  return businessId === 'ALL' && range === 'month';
}

function buildCategoryChartData(rows: Dashboard["byCategory"], showBusiness: boolean) {
  const groups: { label: string; amount: number }[] = [];
  const byLabel: Record<string, { label: string; amount: number }> = {};
  let other = 0;
  rows.forEach(function (item) {
    const amount = Number(item.amount);
    if (String(item.nameTh).replace(/\s+/g, '') === OTHER_CATEGORY_LABEL) { other += amount; return; }
    const label = (showBusiness ? localName(item.businessNameTh, item.businessNameEn) + ' · ' : '') + categoryName(item.nameTh, item.nameEn);
    if (byLabel[label]) byLabel[label].amount += amount;
    else { byLabel[label] = { label: label, amount: amount }; groups.push(byLabel[label]); }
  });
  groups.sort(function (left, right) { return right.amount - left.amount; });
  const visible = groups.slice(0, DOUGHNUT_VISIBLE_CATEGORIES);
  other += groups.slice(DOUGHNUT_VISIBLE_CATEGORIES).reduce(function (sum, item) { return sum + item.amount; }, 0);
  const labels = visible.map(function (item) { return item.label; });
  const values = visible.map(function (item) { return item.amount; });
  if (other > 0) { labels.push(t('payment.other')); values.push(other); }
  return { labels: labels, values: values };
}

// Axis top for the cash-flow bars: null (automatic) unless a few bars dwarf the rest, e.g. a monthly salary.
// Large bars are cut at the returned value, which is the largest remaining bar x1.2 rounded up to a tidy number.
function cashflowAxisMax(income: number[], expense: number[]) {
  const values = income.concat(expense).map(Number).filter(function (value) { return isFinite(value) && value > 0; })
    .sort(function (left, right) { return right - left; });
  if (values.length <= OUTLIER_MIN_BARS) return null;
  for (let index = 0; index < values.length - 1; index += 1) {
    if (values[index] < 4 * values[index + 1]) continue;
    const cut = index + 1;
    return cut <= Math.max(2, Math.floor(values.length / 4)) && cut * 2 < values.length ? niceCeil_(values[index + 1] * 1.2) : null;
  }
  return null;
}

function cashflowAxisMaxFor(range: string, income: number[], expense: number[], businessId: string) {
  if (range === 'day' && usesFixedDailyAxis_(businessId)) return DAILY_AXIS_MAX;
  return cashflowAxisMax(income, expense);
}

function niceCeil_(value: number) {
  const unit = Math.pow(10, Math.floor(Math.log10(value)));
  const steps = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];
  for (let index = 0; index < steps.length; index += 1) if (value / unit <= steps[index] + 1e-9) return steps[index] * unit;
  return 10 * unit;
}

var cashflowChartInstance: import("chart.js").Chart | null = null;
var categoryChartInstance: import("chart.js").Chart | null = null;

function prefersReducedMotion_() {
  return typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function buildCashflowChartOptions(viewportWidth: number, range: string, axisMax: number | null, fixedAxis: boolean) {
  const isMobile = Number(viewportWidth) <= 520;
  const mobileTicks = range === 'day' ? 8 : 6;
  const y: { beginAtZero: boolean; grid: { color: string }; border: { display: boolean }; ticks: { maxTicksLimit: number; stepSize?: number }; max?: number } = { beginAtZero: true, grid: { color: 'rgba(23,48,47,0.08)' }, border: { display: false }, ticks: { maxTicksLimit: isMobile ? 5 : 7 } };
  if (axisMax) y.max = axisMax;
  if ((fixedAxis === undefined ? range === 'day' : fixedAxis) && axisMax === DAILY_AXIS_MAX) y.ticks = { stepSize: DAILY_AXIS_STEP, maxTicksLimit: DAILY_AXIS_MAX / DAILY_AXIS_STEP + 1 };
  return {
    responsive: true,
    maintainAspectRatio: false,
    layout: { padding: { top: 0 } },
    interaction: { intersect: false, mode: 'index' },
    plugins: {
      legend: { position: 'bottom', labels: { boxWidth: 12, boxHeight: 12, usePointStyle: true, pointStyle: 'rectRounded' } },
      tooltip: { enabled: true, callbacks: { label: function (context: import('chart.js').TooltipItem<'bar'>) { return context.dataset.label + ': ' + chartCurrency_().symbol + Number(context.parsed.y || 0).toLocaleString('en-US'); } } }
    },
    scales: {
      x: { grid: { display: false }, ticks: { autoSkip: true, maxRotation: 0, maxTicksLimit: isMobile ? mobileTicks : 16 } },
      y: y
    }
  };
}

// Cut bars: a white break stroke across the bar and its real amount above it.
// Labels are 13px bold with the full amount; on narrow charts 11px bold with a short form (฿114.8k).
function clippedLabelStyle_(chartWidth: number) {
  const compact = chartWidth <= 480;
  const size = compact ? 11 : 13;
  return { compact: compact, size: size, line: size + 3, font: '700 ' + size + 'px' };
}

// The app's currency (app.html) when loaded; the charts also run on their own with the default Thai Baht.
function chartCurrency_() { return typeof appCurrency === 'function' ? appCurrency() : { symbol: '฿', decimals: 2 }; }

function clippedLabelText_(value: number, compact: boolean) {
  const currency = chartCurrency_();
  if (!compact || value < 1000) return currency.symbol + value.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(value) ? 0 : currency.decimals, maximumFractionDigits: currency.decimals });
  const symbol = currency.symbol;
  const trim = function (number: number) { return String(number.toFixed(1)).replace(/\.0$/, ''); };
  return value >= 1000000 ? symbol + trim(value / 1000000) + 'M' : symbol + trim(value / 1000) + 'k';
}

// Decides which cut bars get a label and on which row (0 is the row nearest the bars). Bigger amounts are placed first;
// a label that fits on none of the `maxRows` rows gets -1 and is shown as a triangle only. Rows come back in the order of `items`.
function placeClippedLabels_(items: { center: number; half: number; amount: number }[], maxRows: number, gap: number) {
  const rows = items.map(function () { return -1; });
  const placed: { row: number; center: number; half: number }[] = [];
  items.map(function (item, index) { return index; })
    .sort(function (left, right) { return items[right].amount - items[left].amount; })
    .forEach(function (index) {
      const item = items[index];
      for (let row = 0; row < maxRows; row += 1) {
        const taken = placed.some(function (other) { return other.row === row && Math.abs(other.center - item.center) < other.half + item.half + gap; });
        if (!taken) { rows[index] = row; placed.push({ row: row, center: item.center, half: item.half }); return; }
      }
    });
  return rows;
}

// Space above the plot: the triangle strip, the label rows and a little margin.
function clippedLabelPadding_(rows: number, style: { line: number; size: number }) {
  return 16 + style.size + (rows - 1) * style.line;
}

var clippedBarMarkersPlugin: import("chart.js").Plugin<"bar"> = {
  id: 'clippedBarMarkers',
  // Reserve room above the plot for the label rows the cut bars need (estimated from the bar slots).
  beforeLayout: function (chart: import('chart.js').Chart<'bar', number[]>) {
    // The options renderCharts gave: a padding object and a y axis that may carry max.
    const padding = chart.options.layout!.padding as { top: number };
    const axisMax = (chart.options.scales!.y as { max?: number }).max;
    padding.top = 0;
    if (!axisMax) return;
    const style = clippedLabelStyle_(chart.width);
    const ctx = chart.ctx;
    ctx.save();
    ctx.font = style.font + ' "Noto Sans Thai", Tahoma, sans-serif';
    const count = chart.data.labels!.length;
    const datasets = chart.data.datasets.length;
    const left = 50;
    const slot = Math.max(1, chart.width - left - 6) / Math.max(1, count);
    const barWidth = slot * 0.72 / datasets;
    const items: { amount: number; center: number; half: number }[] = [];
    chart.data.datasets.forEach(function (dataset, datasetIndex) {
      dataset.data.forEach(function (raw, index) {
        const value = Number(raw);
        if (value > axisMax) items.push({ amount: value, center: left + slot * (index + 0.5) + (datasetIndex - (datasets - 1) / 2) * barWidth, half: ctx.measureText(clippedLabelText_(value, style.compact)).width / 2 });
      });
    });
    ctx.restore();
    if (!items.length) return;
    const rows = placeClippedLabels_(items, CLIPPED_LABEL_MAX_ROWS, 6);
    padding.top = clippedLabelPadding_(Math.max.apply(null, rows) + 1, style);
  },
  afterDatasetsDraw: function (chart: import('chart.js').Chart<'bar', number[]>) {
    const markers: ClippedBarMarker[] = [];
    chart.clippedBarMarkers = markers;
    if (!(chart.options.scales!.y as { max?: number }).max) return;
    const ctx = chart.ctx;
    const style = clippedLabelStyle_(chart.width);
    const top = chart.chartArea.top;
    const axisMax = chart.scales.y.max;
    ctx.save();
    ctx.font = style.font + ' "Noto Sans Thai", Tahoma, sans-serif';
    chart.data.datasets.forEach(function (dataset, datasetIndex) {
      chart.getDatasetMeta(datasetIndex).data.forEach(function (bar, index) {
        const value = Number(dataset.data[index]);
        if (!(value > axisMax)) return;
        const text = clippedLabelText_(value, style.compact);
        const half = ctx.measureText(text).width / 2;
        markers.push({ amount: value, fullText: text, font: style.font, x: bar.x, width: (bar as typeof bar & { width: number }).width, color: dataset.backgroundColor, labelHalf: half, half: half, center: Math.min(Math.max(bar.x, chart.chartArea.left + half), chart.width - half) });
      });
    });
    markers.sort(function (left, right) { return left.x - right.x; });
    const capacity = Math.max(0, Math.min(CLIPPED_LABEL_MAX_ROWS, Math.floor((top - 16 - style.size) / style.line) + 1));
    const rows = placeClippedLabels_(markers, capacity, 2);
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'center';
    markers.forEach(function (marker, index) {
      marker.labelCenter = marker.center;
      marker.row = rows[index];
      marker.label = rows[index] >= 0;
      marker.triangle = !marker.label;
      marker.text = marker.label ? marker.fullText : '';
      ctx.fillStyle = marker.color as string;
      if (marker.label) {
        marker.y = top - 12 - marker.row * style.line;
        ctx.fillText(marker.text, marker.center, marker.y);
      } else {
        marker.y = top - 8;
        marker.center = marker.x;
        marker.half = 4;
        ctx.beginPath();
        ctx.moveTo(marker.x, top - 9);
        ctx.lineTo(marker.x - 4.5, top - 2);
        ctx.lineTo(marker.x + 4.5, top - 2);
        ctx.closePath();
        ctx.fill();
      }
      const reach = Math.max(marker.width / 2 + 2, 4);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(marker.x - reach, top + 11);
      ctx.lineTo(marker.x + reach, top + 5);
      ctx.stroke();
    });
    ctx.restore();
  }
};

function updateChart_(instance: import('chart.js').Chart | null, canvasId: string, type: import('chart.js').ChartType, data: import('chart.js').ChartData, options: object, plugins?: import('chart.js').Plugin[]): import('chart.js').Chart {
  if (instance && (instance.config as { type?: string }).type === type && instance.data.datasets.length === data.datasets.length) {
    instance.options = options as import('chart.js').ChartOptions;
    instance.data.labels = data.labels;
    data.datasets.forEach(function (dataset, index) {
      // Cast: Chart.js dataset types have no index signature; the keys copied are the ones the new dataset holds.
      Object.keys(dataset).forEach(function (key) { (instance.data.datasets[index] as unknown as Record<string, unknown>)[key] = (dataset as unknown as Record<string, unknown>)[key]; });
    });
    instance.update(prefersReducedMotion_() ? 'none' : undefined);
    return instance;
  }
  if (instance) instance.destroy();
  return new Chart(document.getElementById(canvasId) as HTMLCanvasElement, { type: type, data: data, options: options as import('chart.js').ChartOptions, plugins: plugins || [] });
}

// Grows a chart frame (see --chart-extra in styles) so label rows above the bars or a long legend do not squeeze the chart itself.
function setChartExtraHeight_(canvasId: string, extra: number) {
  const canvas = document.getElementById(canvasId);
  const frame = canvas && canvas.parentElement;
  if (frame && frame.style) frame.style.setProperty('--chart-extra', Math.max(0, Math.round(extra)) + 'px');
}

// Rows the doughnut legend wraps into (item = colour box + label + gap); `measure` returns a text width in px.
function estimateLegendRows_(labels: string[], availableWidth: number, measure: (text: string) => number) {
  let rows = 1;
  let used = 0;
  labels.forEach(function (label) {
    const width = 12 + 8 + measure(label) + 14;
    if (used > 0 && used + width > availableWidth) { rows += 1; used = 0; }
    used += width;
  });
  return rows;
}

// Chart.js gives the legend at most half of the chart height, so the frame must be twice as tall as the wrapped legend.
function doughnutExtraHeight_(labels: string[]) {
  const canvas = document.getElementById('category-chart');
  const frame = canvas && canvas.parentElement;
  const context = canvas && (canvas as HTMLCanvasElement).getContext && (canvas as HTMLCanvasElement).getContext('2d');
  if (!frame || !context || !frame.clientWidth || !frame.clientHeight) return 0;
  context.save();
  context.font = '12px "Noto Sans Thai", Tahoma, sans-serif';
  const rows = estimateLegendRows_(labels, frame.clientWidth - 20, function (text) { return context.measureText(text).width * 1.08; });
  context.restore();
  const base = frame.clientHeight - (parseFloat(frame.style.getPropertyValue('--chart-extra')) || 0);
  return (rows * DOUGHNUT_LEGEND_ROW_HEIGHT + 10) * 2 - base;
}

function renderCharts(data: Pick<Dashboard, "series" | "byCategory">, showBusiness: boolean) {
  if (typeof Chart === 'undefined') return;
  const cashflow = buildCashflowChartData(data.series);
  const range = typeof appState === 'undefined' ? 'day' : appState.range;
  const businessId = typeof appState === 'undefined' ? 'ALL' : appState.businessId;
  const axisMax = cashflowAxisMaxFor(range, cashflow.income, cashflow.expense, businessId);
  const fixedAxis = range === 'day' && usesFixedDailyAxis_(businessId);
  const cashflowOptions = buildCashflowChartOptions(typeof window === 'undefined' ? 1280 : window.innerWidth, range, axisMax, fixedAxis);
  cashflowChartInstance = updateChart_(cashflowChartInstance, 'cashflow-chart', 'bar', { labels: cashflow.labels, datasets: [
      { label: t('common.income'), data: cashflow.income, backgroundColor: '#16866b' },
      { label: t('common.expense'), data: cashflow.expense, backgroundColor: '#c2413b' }
    ] }, cashflowOptions, [clippedBarMarkersPlugin]);
  setChartExtraHeight_('cashflow-chart', cashflowOptions.layout.padding.top);
  if (cashflowChartInstance!.resize as unknown) cashflowChartInstance!.resize();
  const byBusiness = doughnutByBusiness_(range, businessId);
  const category = byBusiness ? buildBusinessChartData(data.byCategory) : buildCategoryChartData(data.byCategory, showBusiness);
  const colors = byBusiness ? (category as ReturnType<typeof buildBusinessChartData>).colors : category.labels.map(function (label, index) { return label === t('payment.other') ? DOUGHNUT_OTHER_COLOR : DOUGHNUT_COLORS[index]; });
  const title = document.getElementById('category-chart-title');
  if (title) title.textContent = byBusiness ? t('dashboard.byBusiness') : t('dashboard.byCategory');
  setChartExtraHeight_('category-chart', doughnutExtraHeight_(category.labels));
  categoryChartInstance = updateChart_(categoryChartInstance, 'category-chart', 'doughnut', { labels: category.labels, datasets: [{ data: category.values, backgroundColor: colors }] },
    { responsive: true, maintainAspectRatio: false, cutout: '64%', plugins: { legend: { position: 'bottom', labels: { boxWidth: 12, boxHeight: 12, padding: 14, usePointStyle: true, pointStyle: 'circle' } } } });
}
