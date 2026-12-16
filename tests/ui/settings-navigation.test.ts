import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import '../helpers/playwright-browsers.ts';
import { chromium } from 'playwright';
import { loadClientI18n } from '../helpers/client-i18n.ts';

const ui = path.resolve(import.meta.dirname, '..', '..', 'dist', 'ui');

test('settings exposes five Thai sections and dashboard responses are screen-scoped', () => {
  const source = fs.readFileSync(path.join(ui, 'app.html'), 'utf8').replace(/<\/?script>/g, '');
  const context = vm.createContext({ console, Intl, Date, setTimeout, clearTimeout });loadClientI18n(context);
  vm.runInContext(source, context);
  assert.deepEqual(JSON.parse(JSON.stringify(context.settingsSections())), ['general', 'ai', 'businesses', 'categories', 'users']);
  assert.equal(context.canApplyDashboardResponse('dashboard'), true);
  assert.equal(context.canApplyDashboardResponse('settings'), false);
});

test('settings mode hides dashboard chrome and shows one selected section', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const index = fs.readFileSync(path.join(ui, 'index.html'), 'utf8')
      .replace("<?!= include_('ui/chartjs'); ?>", '')
      .replace("<?!= include_('ui/styles'); ?>", fs.readFileSync(path.join(ui, 'styles.html'), 'utf8'))
      .replace(/<\?!= include_\('[^']+'\); \?>/g, '');
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.setContent(index);
    await page.locator('#app').evaluate(element => { element.dataset.screen = 'settings'; });
    await page.locator('#settings-screen').evaluate(element => { (element as HTMLElement).hidden = false; });
    assert.equal(await page.locator('#business-tabs').isVisible(), false);
    assert.equal(await page.locator('#range-tabs').isVisible(), false);
    assert.equal(await page.locator('#period-label').isVisible(), false);
    assert.equal(await page.locator('#add-transaction').isVisible(), false);
    assert.equal(await page.locator('.brand').isVisible(), true);
    assert.equal(await page.locator('#bottom-nav').isVisible(), true);
    assert.equal(await page.locator('[data-settings-section]:not([hidden])').count(), 1);
    assert.equal(await page.locator('[data-settings-target]').count(), 5);
  } finally { await browser.close(); }
});
