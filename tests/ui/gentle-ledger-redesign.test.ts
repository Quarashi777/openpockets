import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import '../helpers/playwright-browsers.ts';
import { chromium } from 'playwright';
import type { Page } from 'playwright';

function appHtml() {
  const ui = path.resolve(import.meta.dirname, '..', '..', 'dist', 'ui');
  return fs.readFileSync(path.join(ui, 'index.html'), 'utf8')
    .replace("<?!= include_('ui/chartjs'); ?>", '')
    .replace("<?!= include_('ui/styles'); ?>", fs.readFileSync(path.join(ui, 'styles.html'), 'utf8'))
    .replace("<?!= include_('ui/i18n-en'); ?>", fs.readFileSync(path.join(ui, 'i18n-en.html'), 'utf8'))
    .replace("<?!= include_('ui/i18n-th'); ?>", fs.readFileSync(path.join(ui, 'i18n-th.html'), 'utf8'))
    .replace("<?!= include_('ui/i18n-ja'); ?>", fs.readFileSync(path.join(ui, 'i18n-ja.html'), 'utf8'))
    .replace("<?!= include_('ui/i18n'); ?>", fs.readFileSync(path.join(ui, 'i18n.html'), 'utf8'))
    .replace("<?!= include_('ui/app'); ?>", fs.readFileSync(path.join(ui, 'app.html'), 'utf8'))
    .replace("<?!= include_('ui/profit-loss'); ?>", fs.readFileSync(path.join(ui, 'profit-loss.html'), 'utf8'))
    .replace(/<\?!= include_\('[^']+'\); \?>/g, '');
}

async function withPage(width: number, run: (page: Page) => Promise<void>) {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    await page.setContent(appHtml());
    await run(page);
  } finally {
    await browser.close();
  }
}

test('gentle ledger uses the approved warm design system', async () => {
  await withPage(1280, async (page) => {
    const state = await page.evaluate(() => ({
      canvas: getComputedStyle(document.body).backgroundColor,
      shellMax: getComputedStyle(document.querySelector('.app-shell')!).maxWidth,
      radius: getComputedStyle(document.querySelector('.panel')!).borderRadius,
      primary: getComputedStyle(document.querySelector('#business-add-toggle')!).backgroundColor,
      net: getComputedStyle(document.querySelector('.dashboard-summary article:nth-child(3) strong')!).color
    }));
    assert.deepEqual(state, {
      canvas: 'rgb(250, 249, 244)',
      shellMax: '1200px',
      radius: '18px',
      primary: 'rgb(36, 93, 83)',
      net: 'rgb(255, 255, 255)'
    });
  });
});

for (const width of [360, 390, 768, 1280]) {
  test(`gentle ledger fits and preserves dashboard comparison at ${width}px`, async () => {
    await withPage(width, async (page) => {
      await page.evaluate(() => {
        // Cast: a partial fixture with only the fields this test reads.
        bootstrapData = ({ user: { role: 'owner' }, businesses: [], categories: [] } as unknown as typeof bootstrapData);
        renderTabs();
        document.getElementById('dashboard')!.hidden = false;
        document.getElementById('dashboard')!.className = '';
      });
      const state = await page.evaluate(() => ({
        viewport: innerWidth,
        page: document.documentElement.scrollWidth,
        periods: Array.from(document.querySelectorAll('#range-tabs button')).map((button) => ({
          label: button.textContent,
          selected: button.getAttribute('aria-selected'),
          visible: (button as HTMLElement).offsetParent !== null
        })),
        summaries: Array.from(document.querySelectorAll('#dashboard .summary-strip article')).map((card) => card.getBoundingClientRect().width)
      }));
      assert.ok(state.page <= state.viewport, JSON.stringify(state));
      assert.deepEqual(state.periods.map((item) => item.label), ['รายวัน', 'รายสัปดาห์', 'รายเดือน']);
      assert.equal(state.periods.filter((item) => item.selected === 'true').length, 1);
      assert.ok(state.periods.every((item) => item.visible));
      assert.equal(state.summaries.length, 3);
      assert.ok(state.summaries.every((cardWidth) => cardWidth >= (width <= 390 ? 95 : 150)), JSON.stringify(state));
    });
  });
}

test('form fields use the same accessible surface treatment', async () => {
  await withPage(390, async (page) => {
    await page.locator('#transaction-form-screen').evaluate((screen: HTMLElement) => { screen.hidden = false; });
    const result = await page.locator('#form-vendor').evaluate((input) => ({
      height: input.getBoundingClientRect().height,
      radius: getComputedStyle(input).borderRadius,
      background: getComputedStyle(input).backgroundColor
    }));
    assert.ok(result.height >= 44);
    assert.equal(result.radius, '10px');
    assert.equal(result.background, 'rgb(255, 254, 250)');
  });
});

test('period label sits between the previous and next controls', async () => {
  await withPage(390, async (page) => {
    const structure = await page.locator('.period-context .period-navigation').evaluate((navigation) =>
      Array.from(navigation.children).map((element) => element.id)
    );
    assert.deepEqual(structure, ['period-prev', 'period-label', 'period-next']);
  });
});

for (const width of [390, 1280]) {
  test(`profit month navigation is one balanced control at ${width}px`, async () => {
    await withPage(width, async (page) => {
      await page.locator('#profit-screen').evaluate((screen: HTMLElement) => { screen.hidden = false; });
      await page.locator('#profit-month-label').evaluate((label) => { label.textContent = 'กันยายน 2026'; });
      assert.equal(await page.locator('.profit-period-navigation').count(), 1);
      const layout = await page.locator('.profit-period-navigation').evaluate((navigation) => {
        const previous = navigation.querySelector('#profit-prev')!.getBoundingClientRect();
        const label = navigation.querySelector('#profit-month-label')!.getBoundingClientRect();
        const next = navigation.querySelector('#profit-next')!.getBoundingClientRect();
        const frame = navigation.getBoundingClientRect();
        return {
          order: Array.from(navigation.children).map((element) => element.id),
          frameWidth: frame.width,
          previousWidth: previous.width,
          previousHeight: previous.height,
          labelCenter: label.left + label.width / 2,
          frameCenter: frame.left + frame.width / 2,
          nextWidth: next.width,
          nextHeight: next.height,
          background: getComputedStyle(navigation).backgroundColor,
          overflow: document.documentElement.scrollWidth > innerWidth
        };
      });
      assert.deepEqual(layout.order, ['profit-prev', 'profit-month-label', 'profit-next']);
      assert.ok(layout.previousWidth >= 44 && layout.previousHeight >= 44, JSON.stringify(layout));
      assert.ok(layout.nextWidth >= 44 && layout.nextHeight >= 44, JSON.stringify(layout));
      assert.ok(Math.abs(layout.labelCenter - layout.frameCenter) < 1, JSON.stringify(layout));
      assert.ok(layout.frameWidth <= 440, JSON.stringify(layout));
      assert.equal(layout.background, 'rgb(229, 240, 235)');
      assert.equal(layout.overflow, false);
    });
  });
}

for (const width of [390, 768, 1280]) {
  test(`profit comparison uses labeled business cards without horizontal overflow at ${width}px`, async () => {
    await withPage(width, async (page) => {
      await page.evaluate(() => {
        // Cast: a partial fixture with only the fields this test reads.
        bootstrapData = ({ user: { role: 'owner' }, businesses: [], categories: [] } as unknown as typeof bootstrapData);
        appState.businessId = 'ALL';
        document.getElementById('profit-screen')!.hidden = false;
        const data = {
          period: { label: 'กันยายน 2026' },
          columns: [
            { businessId: 'household', nameTh: 'ครัวเรือน' },
            { businessId: 'workshop', nameTh: 'งานฝีมือ' },
            { businessId: 'shop', nameTh: 'ร้านค้า' }
          ],
          totals: { income: [93200, 6000, 0], expense: [8181, 6460, 2901], net: [85019, -460, -2901] },
          income: [
            { businessId: 'household', nameTh: 'เงินเดือน', amounts: [93200, 0, 0], ratios: [1, 0, 0] },
            { businessId: 'workshop', nameTh: 'ขายสินค้า', amounts: [0, 6000, 0], ratios: [0, 1, 0] }
          ],
          expense: [
            { businessId: 'household', nameTh: 'อาหารและเครื่องดื่ม', amounts: [8181, 0, 0], ratios: [1, 0, 0] },
            { businessId: 'workshop', nameTh: 'อุปกรณ์และวัสดุสิ้นเปลือง', amounts: [0, 6460, 0], ratios: [0, 1, 0] },
            { businessId: 'shop', nameTh: 'ซื้อสินค้าสำหรับขาย', amounts: [0, 0, 2901], ratios: [0, 0, 1] },
            { businessId: 'shop', nameTh: 'ว่าง', amounts: [0, 0, 0], ratios: [0, 0, 0] }
          ]
        };
        // Cast: a partial fixture with only the fields this test reads.
        renderProfitLoss((data as unknown as Parameters<typeof renderProfitLoss>[0]));
        // Cast: a partial fixture with only the fields this test reads.
        appState.profitData = data as unknown as ProfitLoss;
        initializeProfitLossUi();
      });
      await page.locator('#profit-view-businesses').click();
      const state = await page.evaluate(() => ({
        toggleLabels: Array.from(document.querySelectorAll('#profit-view-toggle button')).map((button) => button.textContent.trim()),
        selectedModes: Array.from(document.querySelectorAll('#profit-view-toggle button[aria-selected="true"]')).map((button) => button.id),
        hasCheckbox: Boolean(document.querySelector('#profit-compare')),
        businessNames: Array.from(document.querySelectorAll('.profit-business-card h2')).map((heading) => heading.textContent.trim()),
        categoryNames: Array.from(document.querySelectorAll('.profit-business-card .profit-category-name')).map((name) => name.textContent.trim()),
        summaries: Array.from(document.querySelectorAll('.profit-business-card .profit-business-summary')).map((summary) => summary.textContent),
        total: document.querySelector('.profit-total')?.textContent,
        overflow: document.documentElement.scrollWidth > innerWidth
      }));
      assert.deepEqual(state.toggleLabels, ['รวม', 'ตามบัญชี', 'ตามวิธีจ่าย']);
      assert.deepEqual(state.selectedModes, ['profit-view-businesses']);
      assert.equal(state.hasCheckbox, false);
      assert.deepEqual(state.businessNames, ['ครัวเรือน', 'งานฝีมือ', 'ร้านค้า']);
      assert.ok(state.categoryNames.includes('อาหารและเครื่องดื่ม'));
      assert.ok(state.categoryNames.includes('อุปกรณ์และวัสดุสิ้นเปลือง'));
      assert.ok(state.categoryNames.includes('ซื้อสินค้าสำหรับขาย'));
      assert.ok(!state.categoryNames.includes('ว่าง'));
      assert.ok(state.summaries.every((summary) => summary.includes('รายรับ') && summary.includes('รายจ่าย') && summary.includes('คงเหลือ')));
      assert.match(state.total!, /คงเหลือรวม/);
      assert.equal(state.overflow, false);
      await page.locator('#profit-view-summary').click();
      assert.equal(await page.locator('.profit-business-card').count(), 0);
      assert.equal(await page.locator('#profit-view-summary').getAttribute('aria-selected'), 'true');
    });
  });
}

test('mobile navigation centers a dedicated add action among five tabs', async () => {
  await withPage(390, async (page) => {
    const layout = await page.evaluate(() => {
      // Cast: a partial fixture with only the fields this test reads.
      bootstrapData = ({ user: { role: 'owner' }, businesses: [], categories: [] } as unknown as typeof bootstrapData);
      renderNavigation();
      document.getElementById('add-transaction')!.hidden = false;
      const nav = document.getElementById('bottom-nav');
      const buttons = Array.from(nav!.querySelectorAll('button'));
      const add = document.getElementById('bottom-add-transaction');
      const settings = nav!.querySelector('[data-screen="profit"]');
      const addBox = add!.getBoundingClientRect();
      const settingsBox = settings!.getBoundingClientRect();
      const navBox = nav!.getBoundingClientRect();
      return {
        count: buttons.length,
        labels: buttons.map((button) => button.textContent),
        addDisplay: getComputedStyle(add!).display,
        fabDisplay: getComputedStyle(document.getElementById('add-transaction')!).display,
        navRadius: getComputedStyle(nav!).borderRadius,
        addCenter: addBox.top + addBox.height / 2,
        settingsCenter: settingsBox.top + settingsBox.height / 2,
        separate: addBox.right <= settingsBox.left,
        navCenter: navBox.top + (navBox.height - 8) / 2
      };
    });
    assert.equal(layout.count, 5);
    assert.deepEqual(layout.labels, ['หน้าหลัก', 'รายการ', '＋ เพิ่ม', 'เงินออม', 'สรุป']);
    assert.notEqual(layout.addDisplay, 'none');
    assert.equal(layout.fabDisplay, 'none');
    assert.equal(layout.navRadius, '0px');
    assert.ok(layout.separate, JSON.stringify(layout));
    assert.ok(Math.abs(layout.addCenter - layout.settingsCenter) < 1, JSON.stringify(layout));
    assert.ok(Math.abs(layout.addCenter - layout.navCenter) < 6, JSON.stringify(layout));
  });
});

test('mobile browsers use the physical device viewport', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await page.setContent(appHtml());
    assert.equal(await page.evaluate(() => innerWidth), 390);
  } finally {
    await browser.close();
  }
});

// P5: คงเหลือ (income minus expense) is "Remaining" in English and 残り in Japanese, so it is not mixed up with a savings
// balance ("Balance", 残高 in the passbook).
test('the คงเหลือ labels follow the language: Remaining in English, 残り in Japanese, คงเหลือ in Thai; the passbook balance stays apart', async () => {
  await withPage(390, async (page) => {
    const labels = await page.evaluate(() => {
      bootstrapData = ({ user: { role: 'owner' }, businesses: [], categories: [] } as unknown as typeof bootstrapData);
      appState.businessId = 'ALL';
      const data = { period: { label: 'September 2026' }, columns: [{ businessId: 'household', nameTh: 'ครัวเรือน' }],
        totals: { income: [100], expense: [40], net: [60] }, income: [], expense: [] };
      const read = () => {
        renderProfitLoss((data as unknown as Parameters<typeof renderProfitLoss>[0]));
        const strip = Array.from(document.querySelectorAll('#profit-table .profit-totals-strip .profit-business-metric.net span')).map((span) => span.textContent);
        return { home: document.querySelector('#summary-net')!.previousElementSibling!.textContent, strip: strip[strip.length - 1], total: document.querySelector('#profit-table .profit-total')!.textContent };
      };
      const thai = read();
      setLanguage('en');
      const english = read();
      const englishBalance = t('savings.balance');
      setLanguage('ja');
      return { thai, english, japanese: read(), englishBalance, japaneseBalance: t('savings.balance'), japaneseDelete: t('savings.deleteConfirm', { amount: '¥1' }) };
    });
    assert.equal(labels.thai.home, 'คงเหลือ');
    assert.equal(labels.english.home, 'Remaining');
    assert.match(String(labels.thai.total), /^คงเหลือ(รวม)? /);
    assert.match(String(labels.english.total), /^(Remaining|Total remaining) /);
    assert.deepEqual([labels.thai.strip, labels.english.strip, labels.japanese.strip], ['คงเหลือ', 'Remaining', '残り']);
    assert.equal(labels.japanese.home, '残り');
    assert.deepEqual([labels.englishBalance, labels.japaneseBalance], ['Balance', '残高']);
    assert.match(labels.japaneseDelete, /^残高 ¥1 /);
  });
});
