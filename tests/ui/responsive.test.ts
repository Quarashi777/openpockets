import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import '../helpers/playwright-browsers.ts';
import { chromium } from 'playwright';
import { clientI18nHtml } from '../helpers/client-i18n.ts';

function pageHtml() {
  const ui = path.resolve(import.meta.dirname, '..', '..', 'dist', 'ui');
  return fs.readFileSync(path.join(ui, 'index.html'), 'utf8')
    .replace("<?!= include_('ui/styles'); ?>", fs.readFileSync(path.join(ui, 'styles.html'), 'utf8'))
    .replace("<?!= include_('ui/app'); ?>", '');
}

for (const width of [375, 1280]) {
  test(`dashboard fits a ${width}px viewport without horizontal page overflow`, async () => {
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage({ viewport: { width, height: 800 } });
      await page.setContent(pageHtml());
      await page.locator('#period-label').evaluate((element) => { element.textContent = 'เดือนอ้างอิง: สิงหาคม 2026 · ช่วงรวม: 2026-07-27 – 2026-09-06'; });
      const metrics = await page.evaluate(() => ({ viewport: innerWidth, page: document.documentElement.scrollWidth, cards: document.querySelectorAll('#dashboard .summary-strip article').length }));
      assert.equal(metrics.cards, 3);
      assert.ok(metrics.page <= metrics.viewport, `page width ${metrics.page} exceeds ${metrics.viewport}`);
    } finally {
      await browser.close();
    }
  });
}

test('native receipt file inputs stay hidden at supported form widths', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const width of [375, 768, 1280]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      await page.setContent(pageHtml());
      const displays = await page.locator('#receipt-file, #receipt-camera-file')
        .evaluateAll(inputs => inputs.map(input => getComputedStyle(input).display));
      assert.deepEqual(displays, ['none', 'none'], `${width}px exposed native file inputs`);
      await page.close();
    }
  } finally {
    await browser.close();
  }
});

test('transaction controls remain readable and contained before and after input focus', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const width of [375, 430, 768, 1280]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      await page.setContent(pageHtml());
      await page.evaluate(() => {
        document.getElementById('dashboard')!.hidden = true;
        document.getElementById('transaction-form-screen')!.hidden = false;
      });
      for (const date of ['', '2026-09-17']) {
        await page.locator('#form-date').fill(date);
        const bounds = await page.locator('#form-date').evaluate(input => {
          const field = input.getBoundingClientRect();
          const label = input.parentElement!.getBoundingClientRect();
          return { left: field.left, right: field.right, labelLeft: label.left, labelRight: label.right };
        });
        assert.ok(bounds.left >= bounds.labelLeft && bounds.right <= bounds.labelRight + 1, `${width}px date escapes label`);
      }
      for (const selector of ['#form-amount', '#form-vendor', '#form-note']) {
        await page.locator(selector).fill(selector === '#form-amount' ? '192' : 'ทดสอบ');
        await page.locator('#form-title').click();
      }
      const fonts = await page.locator('#transaction-form input:visible, #transaction-form select:visible, #transaction-form textarea:visible')
        .evaluateAll(inputs => inputs.map(input => ({ id: input.id, size: parseFloat(getComputedStyle(input).fontSize) })));
      for (const font of fonts) assert.ok(font.size >= 16, `${width}px ${font.id} font ${font.size}px risks iOS focus zoom`);
      await page.locator('#form-save').scrollIntoViewIfNeeded();
      const bounds = await page.locator('#form-save').boundingBox();
      assert.ok(bounds!.x >= 0 && bounds!.x + bounds!.width <= width, `${width}px save is clipped`);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width}px page overflows`);
      await page.close();
    }
  } finally { await browser.close(); }
});

function dashboardRuntimeHtml() {
  const ui = path.resolve(import.meta.dirname, '..', '..', 'dist', 'ui');
  return fs.readFileSync(path.join(ui, 'index.html'), 'utf8')
    .replace("<?!= include_('ui/chartjs'); ?>", fs.readFileSync(path.join(ui, 'chartjs.html'), 'utf8'))
    .replace("<?!= include_('ui/styles'); ?>", fs.readFileSync(path.join(ui, 'styles.html'), 'utf8'))
    .replace("<?!= include_('ui/app'); ?>", fs.readFileSync(path.join(ui, 'app.html'), 'utf8'))
    .replace("<?!= include_('ui/charts'); ?>", fs.readFileSync(path.join(ui, 'charts.html'), 'utf8'))
    .replace("<?!= include_('ui/i18n-en'); ?>", fs.readFileSync(path.join(ui, 'i18n-en.html'), 'utf8'))
    .replace("<?!= include_('ui/i18n-th'); ?>", fs.readFileSync(path.join(ui, 'i18n-th.html'), 'utf8'))
    .replace("<?!= include_('ui/i18n-ja'); ?>", fs.readFileSync(path.join(ui, 'i18n-ja.html'), 'utf8'))
    .replace("<?!= include_('ui/i18n'); ?>", fs.readFileSync(path.join(ui, 'i18n.html'), 'utf8'))
    .replace("<?!= include_('ui/savings'); ?>", fs.readFileSync(path.join(ui, 'savings.html'), 'utf8'))
    .replace(/<\?!= include_\('[^']+'\); \?>/g, '');
}

test('category empty state follows expense category data and stays inside its chart card', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const width of [375, 768, 1280]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      await page.setContent(dashboardRuntimeHtml());
      await page.evaluate(() => {
        setStatus = function () {};
        document.getElementById('dashboard')!.hidden = false;
        appState.businessId = 'ALL';
        // Cast: a partial fixture with only the fields this test reads.
        renderDashboard(({ period:{range:'day',label:'วันนี้'},summary:{income:0,expense:0,net:0},series:[],byCategory:[],recent:[] } as unknown as Parameters<typeof renderDashboard>[0]));
      });
      assert.equal(await page.locator('#category-empty').isVisible(), true, `${width}px initial zero state must show category empty text`);
      assert.equal(await page.locator('#category-chart').isVisible(), false, `${width}px initial zero state must hide chart`);
      assert.equal(await page.locator('#recent-empty').isVisible(), true, `${width}px initial zero state must show recent empty text`);
      await page.evaluate(() => {
        // Cast: a partial fixture with only the fields this test reads.
        renderDashboard(({ period:{range:'day',label:'วันนี้'},summary:{income:0,expense:2750,net:-2750},series:[],byCategory:[{nameTh:'สินค้า',amount:2750}],recent:[{date:'2026-09-15',type:'expense',amount:2750,productName:'สินค้ากรอบ',categoryNameTh:'สินค้า',vendor:'ร้านค้า',businessNameTh:'ร้านค้า'}] } as unknown as Parameters<typeof renderDashboard>[0]));
      });
      const dataState = await page.evaluate(() => {
        const empty = document.getElementById('category-empty');
        const chart = document.getElementById('category-chart');
        return { emptyHidden:empty!.hidden,emptyDisplay:getComputedStyle(empty!).display,chartHidden:chart!.hidden,chartDisplay:getComputedStyle(chart!).display,chartWidth:chart!.getBoundingClientRect().width,chartHeight:chart!.getBoundingClientRect().height,contentVisibility:getComputedStyle(chart!.closest('.dashboard-content')!).visibility };
      });
      assert.equal(dataState.emptyDisplay, 'none', `${width}px data state must remove category empty text from layout: ${JSON.stringify(dataState)}`);
      assert.equal(await page.locator('#category-chart').isVisible(), true, `${width}px data state must show chart: ${JSON.stringify(dataState)}`);
      assert.equal(await page.locator('#recent-empty').isVisible(), false, `${width}px recent data must hide its own empty state`);
      assert.equal(await page.locator('#recent-list .transaction-row div').textContent(), 'สินค้ากรอบ · สินค้า · ร้านค้า');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width}px recent product summary overflows`);
      // Cast: a partial fixture with only the fields this test reads.
      await page.evaluate(() => renderDashboard(({ period:{range:'day',label:'วันนี้'},summary:{income:500,expense:0,net:500},series:[],byCategory:[],recent:[{date:'2026-09-15',type:'income',amount:500,categoryNameTh:'ขายปลีก',vendor:'ลูกค้า',businessNameTh:'ร้านค้า'}] } as unknown as Parameters<typeof renderDashboard>[0])));
      assert.equal(await page.locator('#category-empty').isVisible(), true, `${width}px income-only state must show expense empty text`);
      assert.equal(await page.locator('#category-chart').isVisible(), false, `${width}px income-only state must hide chart`);
      assert.equal(await page.locator('#recent-empty').isVisible(), false, `${width}px income-only recent data must not show recent empty state`);
      const boxes = await page.evaluate(() => {
        const empty = document.getElementById('category-empty')!.getBoundingClientRect();
        const frame = document.getElementById('category-empty')!.parentElement!.getBoundingClientRect();
        const recent = document.getElementById('recent-list')!.closest('.panel')!.getBoundingClientRect();
        return { empty:{top:empty.top,bottom:empty.bottom,left:empty.left,right:empty.right}, frame:{top:frame.top,bottom:frame.bottom,left:frame.left,right:frame.right}, recent:{top:recent.top,bottom:recent.bottom} };
      });
      assert.ok(boxes.empty.top >= boxes.frame.top && boxes.empty.bottom <= boxes.frame.bottom, `${width}px empty state escapes chart frame`);
      assert.ok(boxes.empty.bottom <= boxes.recent.top, `${width}px empty state overlaps recent transactions`);
      // Cast: a partial fixture with only the fields this test reads.
      await page.evaluate(() => renderDashboard(({ period:{range:'day',label:'วันนี้'},summary:{income:0,expense:2750,net:-2750},series:[],byCategory:[{nameTh:'สินค้า',amount:2750}],recent:[] } as unknown as Parameters<typeof renderDashboard>[0])));
      assert.equal(await page.locator('#category-empty').isVisible(), false, `${width}px empty-to-data transition must hide category empty text`);
      assert.equal(await page.locator('#recent-empty').isVisible(), true, `${width}px empty recent list must show only its own empty state`);
      await page.close();
    }
  } finally { await browser.close(); }
});

test('dashboard failure hides zero placeholders and retry success restores confirmed values', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 375, height: 900 } });
    await page.setContent(dashboardRuntimeHtml());
    await page.evaluate(() => {
      document.getElementById('dashboard')!.hidden = false;
      showDashboardError('เกิดข้อผิดพลาด กรุณาลองใหม่');
    });
    assert.equal(await page.locator('#dashboard .dashboard-content').evaluate(node => getComputedStyle(node).visibility), 'hidden');
    assert.equal(await page.locator('#summary-expense').isVisible(), false);
    await page.evaluate(() => {
      renderDashboard(({ period:{range:'day',label:'สิงหาคม 2026'}, summary:{income:0,expense:2750,net:-2750},
        // Cast: a partial fixture with only the fields this test reads.
        series:[], byCategory:[{businessId:'household',categoryId:'hh_food',nameTh:'อาหาร',amount:2750}], recent:[] } as unknown as Parameters<typeof renderDashboard>[0]));
    });
    assert.equal(await page.locator('#dashboard .dashboard-content').evaluate(node => getComputedStyle(node).visibility), 'visible');
    assert.match((await page.locator('#summary-expense').textContent())!, /2,750/);
    assert.equal(await page.locator('#status').isVisible(), false);
  } finally { await browser.close(); }
});

for (const width of [375, 768, 1280]) {
  test(`settings fit a ${width}px viewport with stable actions and bottom navigation clearance`, async () => {
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      await page.setContent(pageHtml());
      await page.locator('#app').evaluate(element => { element.dataset.screen = 'settings'; });
      await page.locator('#settings-screen').evaluate(element => { (element as HTMLElement).hidden = false; });
      await page.locator('#business-settings-list').evaluate(element => {
        element.innerHTML = '<article class="settings-row category-settings-row"><div class="settings-row-main"><strong>บัญชีขายสินค้าบรรจุถุงขนาดเล็กสำหรับร้านค้าปลีก</strong><span class="settings-email">very-long-finance-user-address-for-responsive-verification@example-business-domain.test</span></div><div class="settings-actions"><button>แก้ไข</button><button>เก็บถาวร</button></div></article>';
      });
      const metrics = await page.evaluate(() => {
        const nav = document.getElementById('bottom-nav')!.getBoundingClientRect();
        const settings = document.getElementById('settings-screen')!.getBoundingClientRect();
        const buttons = Array.from(document.querySelectorAll('#settings-screen button')).filter(button => (button as HTMLElement).offsetParent !== null);
        return { viewport: innerWidth, page: document.documentElement.scrollWidth, bottomClearance: document.documentElement.scrollHeight - settings.bottom, navHeight: nav.height, minButtonHeight: Math.min(...buttons.map(button => button.getBoundingClientRect().height)) };
      });
      assert.ok(metrics.page <= metrics.viewport, `page width ${metrics.page} exceeds ${metrics.viewport}`);
      assert.ok(metrics.bottomClearance >= metrics.navHeight, `bottom clearance ${metrics.bottomClearance} is below navigation height ${metrics.navHeight}`);
      assert.ok(metrics.minButtonHeight >= 44, `button height ${metrics.minButtonHeight} is below 44px`);
    } finally { await browser.close(); }
  });
}

test('receipt preprocessing converts a selected PNG to a JPEG preview', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const receipt = fs.readFileSync(path.resolve(import.meta.dirname, '..', '..', 'dist', 'ui', 'receipt.html'), 'utf8');
    await page.setContent('<input id="receipt-file" type="file"><input id="receipt-camera-file" type="file" capture="environment"><button id="receipt-select"></button><button id="receipt-capture"></button><img id="receipt-preview" hidden><button id="receipt-analyze"></button><small id="receipt-business-hint" hidden></small><select id="form-business"></select><button id="receipt-remove"></button><div id="form-errors"></div>' + clientI18nHtml + receipt);
    await page.evaluate(() => initializeReceiptUi());
    await page.locator('#receipt-file').setInputFiles({ name: 'receipt.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64') });
    await page.waitForFunction(() => (document.getElementById('receipt-preview')! as HTMLImageElement).src.startsWith('data:image/jpeg'));
    assert.equal(await page.locator('#receipt-preview').getAttribute('hidden'), null);
  } finally { await browser.close(); }
});

test('shipping confirmation fits 375, 768, and 1280px without hiding controls', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const ui = path.resolve(import.meta.dirname, '..', '..', 'dist', 'ui');
    const html = fs.readFileSync(path.join(ui, 'index.html'), 'utf8')
      .replace("<?!= include_('ui/styles'); ?>", fs.readFileSync(path.join(ui, 'styles.html'), 'utf8'))
      .replace("<?!= include_('ui/i18n'); ?>", () => clientI18nHtml)
      .replace("<?!= include_('ui/receipt'); ?>", fs.readFileSync(path.join(ui, 'receipt.html'), 'utf8'))
      .replace(/<\?!= include_\('[^']+'\); \?>/g, '');
    for (const width of [375, 768, 1280]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      await page.setContent(html);
      await page.evaluate(() => {
        bootstrapData = ({ businesses: [{ id: 'shop', nameTh: 'ร้านค้า' }], categories: [
          { id: 'stock', businessId: 'shop', type: 'expense', nameTh: 'ซื้อสินค้า', nameEn: 'Shops', keywords: '' },
          { id: 'shipping', businessId: 'shop', type: 'expense', nameTh: 'ค่าขนส่งและจัดส่ง', nameEn: 'Delivery', keywords: 'delivery' }
        // Cast: a partial fixture with only the fields this test reads.
        ] } as unknown as typeof bootstrapData);
        formValue = id => id === 'form-business' ? 'shop' : 'expense';
        categoriesForForm = ((businessId: string, type: string) => bootstrapData!.categories.filter((row) => row.businessId === businessId && row.type === type)) as typeof categoriesForForm;
        document.getElementById('transaction-form-screen')!.hidden = false;
        document.getElementById('app')!.dataset.screen = 'form';
        receiptImageState = { detailState: createReceiptDetailState({ receiptSummary: {
          paymentTotalSatang: 28100, orderDiscountSatang: 7800, shippingFeeSatang: 7700,
          shippingDiscountSatang: 3800, receiptTaxSatang: 0, receiptTaxMode: 'none', roundingSatang: 0,
          couponScope: 'all_products', paymentStatus: 'confirmed'
        }, items: [{ name: 'Shop package with a deliberately long product name', quantity: 4,
          unitPriceSatang: 8000, baseAmountSatang: 32000, discountSatang: 0, taxSatang: 0,
          taxMode: 'none', businessId: 'shop', categoryId: 'stock', finalAmountSatang: 32000 }] }, 'shop') };
        renderReceiptDetails();
        const saveError = document.getElementById('form-save-error');
        saveError!.hidden = false;
        saveError!.textContent = 'ขั้นตอน: บันทึกรูปใบเสร็จ · ไม่สามารถเข้าถึงโฟลเดอร์เก็บรูปใบเสร็จได้ (RECEIPT_STORAGE_ACCESS)';
      });
      const metrics = await page.evaluate(() => {
        document.getElementById('form-save')!.scrollIntoView({ block: 'center' });
        const save = document.getElementById('form-save')!.getBoundingClientRect();
        const saveError = document.getElementById('form-save-error')!.getBoundingClientRect();
        const nav = document.getElementById('bottom-nav')!.getBoundingClientRect();
        return { viewport: innerWidth, page: document.documentElement.scrollWidth,
          saveBottom: save.bottom, navTop: nav.top, netVisible: document.getElementById('receipt-net-shipping')!.offsetParent !== null,
          saveErrorVisible: saveError.height > 0, saveErrorAboveButton: saveError.bottom <= save.top,
          shippingLabels: Array.from(document.querySelectorAll('#receipt-details label')).filter(label => /ค่าจัดส่ง/.test(label.textContent)).length,
          advancedOpen: (document.getElementById('receipt-advanced')! as HTMLDialogElement).open,
          zeroBasisVisible: Boolean(document.querySelector('.receipt-zero-basis')),
          floatingAddVisible: document.getElementById('add-transaction')!.offsetParent !== null,
          matchedText: document.getElementById('receipt-reconciliation')!.textContent };
      });
      assert.ok(metrics.page <= metrics.viewport, `${width}px receipt page overflows: ${JSON.stringify(metrics)}`);
      assert.ok(metrics.saveBottom <= metrics.navTop, `${width}px save button is hidden by navigation: ${JSON.stringify(metrics)}`);
      assert.equal(metrics.saveErrorVisible, true);
      assert.equal(metrics.saveErrorAboveButton, true);
      assert.equal(metrics.netVisible, true);
      assert.ok(metrics.shippingLabels >= 3);
      assert.equal(metrics.advancedOpen, false);
      assert.equal(metrics.zeroBasisVisible, false);
      assert.equal(metrics.floatingAddVisible, false);
      assert.match(metrics.matchedText, /ยอดเงินตรง/);
      assert.match(metrics.matchedText, /ข้อมูลที่จำเป็น/);
      await page.close();
    }
  } finally { await browser.close(); }
});
