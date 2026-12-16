import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import '../helpers/playwright-browsers.ts';
import { chromium } from 'playwright';
import type { Page } from 'playwright';
import { clientI18nHtml } from '../helpers/client-i18n.ts';

function appHtml() {
  const ui = path.resolve(import.meta.dirname, '..', '..', 'dist', 'ui');
  return fs.readFileSync(path.join(ui, 'index.html'), 'utf8')
    .replace("<?!= include_('ui/chartjs'); ?>", '')
    .replace("<?!= include_('ui/styles'); ?>", fs.readFileSync(path.join(ui, 'styles.html'), 'utf8'))
    .replace("<?!= include_('ui/i18n'); ?>", clientI18nHtml)
    .replace("<?!= include_('ui/app'); ?>", fs.readFileSync(path.join(ui, 'app.html'), 'utf8'))
    .replace(/<\?!= include_('[^']+'); \?>/g, '');
}

async function withPage(width: number, run: (page: Page) => Promise<void>) {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width, height: 844 } });
    await page.setContent(appHtml());
    await run(page);
  } finally {
    await browser.close();
  }
}

for (const width of [360, 390]) {
test(`mobile business choices wrap into the ${width}px viewport without horizontal scrolling`, async () => {
  await withPage(width, async (page) => {
    await page.evaluate(() => {
      bootstrapData = ({ user: { role: 'owner' }, businesses: [
        { id: 'household', nameTh: 'ครัวเรือน' },
        { id: 'workshop', nameTh: 'งานฝีมือ' },
        { id: 'shop', nameTh: 'ร้านค้า' }
      // Cast: a partial fixture with only the fields this test reads.
      ], categories: [] } as unknown as typeof bootstrapData);
      renderNavigation();
      renderTabs();
    });
    const state = await page.locator('#business-tabs').evaluate((element) => ({
      clientWidth: element.clientWidth,
      scrollWidth: element.scrollWidth,
      buttonRights: Array.from(element.querySelectorAll('button')).map((button) => button.getBoundingClientRect().right)
    }));
    assert.ok(state.scrollWidth <= state.clientWidth, JSON.stringify(state));
    assert.ok(state.buttonRights.every((right) => right <= width), JSON.stringify(state));
  });
});
}

test('mobile add action is centered inside the bottom navigation and cannot cover page content', async () => {
  await withPage(390, async (page) => {
    await page.evaluate(() => {
      // Cast: a partial fixture with only the fields this test reads.
      bootstrapData = ({ user: { role: 'owner' }, businesses: [], categories: [] } as unknown as typeof bootstrapData);
      renderNavigation();
      document.getElementById('add-transaction')!.hidden = false;
    });
    const layout = await page.evaluate(() => {
      const add = document.getElementById('bottom-add-transaction')!.getBoundingClientRect();
      const nav = document.getElementById('bottom-nav')!.getBoundingClientRect();
      const fab = getComputedStyle(document.getElementById('add-transaction')!).display;
      return { addTop: add.top, addBottom: add.bottom, navTop: nav.top, navBottom: nav.bottom, fab };
    });
    assert.ok(layout.addTop >= layout.navTop && layout.addBottom <= layout.navBottom, JSON.stringify(layout));
    assert.equal(layout.fab, 'none');
  });
});

test('all-business category filter disambiguates duplicate Thai names without changing values', async () => {
  await withPage(390, async (page) => {
    const options = await page.evaluate(() => {
      bootstrapData = ({
        user: { role: 'owner' },
        businesses: [
          { id: 'household', nameTh: 'ครัวเรือน' },
          { id: 'shop', nameTh: 'ร้านค้า' }
        ],
        categories: [
          { id: 'hh_other', businessId: 'household', type: 'expense', nameTh: 'อื่นๆ' },
          { id: 'shop_other', businessId: 'shop', type: 'expense', nameTh: 'อื่นๆ' },
          { id: 'hh_food', businessId: 'household', type: 'expense', nameTh: 'อาหาร' }
        ]
      // Cast: a partial fixture with only the fields this test reads.
      } as unknown as typeof bootstrapData);
      appState.businessId = 'ALL';
      (document.getElementById('filter-type')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value = 'expense';
      refreshTransactionCategories();
      return Array.from((document.getElementById('filter-category')! as HTMLSelectElement).options).map((option) => ({ value: option.value, text: option.textContent }));
    });
    assert.deepEqual(options, [
      { value: '', text: 'ทั้งหมด' },
      { value: 'hh_other', text: 'อื่นๆ · ครัวเรือน' },
      { value: 'shop_other', text: 'อื่นๆ · ร้านค้า' },
      { value: 'hh_food', text: 'อาหาร' }
    ]);
  });
});

test('bottom navigation tracks the visible screen with a structural active marker', async () => {
  await withPage(390, async (page) => {
    const state = await page.evaluate(() => {
      // Cast: a partial fixture with only the fields this test reads.
      bootstrapData = ({ user: { role: 'owner' }, businesses: [], categories: [] } as unknown as typeof bootstrapData);
      // Cast: a test double that implements only what this test calls.
      loadTransactions = (function () {}) as unknown as typeof loadTransactions;
      renderNavigation();
      showScreen('transactions');
      const buttons = Array.from(document.querySelectorAll('#bottom-nav button'));
      return buttons.map((button) => ({ current: button.getAttribute('aria-current'), screen: (button as HTMLElement).dataset.screen, marker: getComputedStyle(button, '::before').content }));
    });
    assert.equal(state.filter((item) => item.current === 'page').length, 1);
    assert.equal(state.find((item) => item.current === 'page')!.screen, 'transactions');
    assert.notEqual(state.find((item) => item.current === 'page')!.marker, 'none');
  });
});

test('transaction entry and confirmation retain the transactions navigation context', async () => {
  await withPage(390, async (page) => {
    const states = await page.evaluate(() => {
      // Cast: a partial fixture with only the fields this test reads.
      bootstrapData = ({ user: { role: 'owner' }, businesses: [], categories: [] } as unknown as typeof bootstrapData);
      renderNavigation();
      showScreen('form');
      const form = (document.querySelector('#bottom-nav button[aria-current="page"]') as HTMLElement)?.dataset.screen;
      showScreen('saved');
      const saved = (document.querySelector('#bottom-nav button[aria-current="page"]') as HTMLElement)?.dataset.screen;
      return { form, saved };
    });
    assert.deepEqual(states, { form: 'transactions', saved: 'transactions' });
  });
});

test('visual system prioritizes Thai typography and a balanced dashboard toolbar', async () => {
  await withPage(1280, async (page) => {
    const result = await page.evaluate(() => {
      const font = getComputedStyle(document.body).fontFamily;
      const toolbar = document.querySelector('.dashboard-toolbar');
      return { font, toolbarDisplay: toolbar ? getComputedStyle(toolbar).display : null };
    });
    assert.match(result.font, /^"?Noto Sans Thai/i);
    assert.equal(result.toolbarDisplay, 'grid');
  });
});
