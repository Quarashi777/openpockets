import assert from 'node:assert/strict';
import test from 'node:test';
import { openApp } from '../helpers/live-page.ts';

test('a failed text replacement is logged, keeps the page as it was, and startApp still finishes', async () => {
  let english = false;
  const { page, browser, calls, consoleErrors } = await openApp({
    intercept: (name, args, server) => {
      if (!english || name !== 'getBootstrap') return undefined;
      const result: ApiSuccess<Bootstrap> = JSON.parse(JSON.stringify(server.getBootstrap()));
      result.data.language = 'en';
      return result;
    }
  });
  try {
    const before = await page.evaluate(() => {
      // An attribute name with a space makes setAttribute throw after the title text was already replaced.
      // The header name is fixed text, so give the test its own translated element.
      const title = document.createElement('span');
      title.setAttribute('data-i18n', 'app.title');
      document.body.appendChild(title);
      const broken = document.createElement('span');
      broken.setAttribute('data-i18n-attr', 'bad name:app.title');
      document.body.appendChild(broken);
      return { title: document.querySelector('[data-i18n="app.title"]')!.textContent, lang: document.documentElement.lang };
    });
    english = true;
    const dashboardCalls = calls.filter((call) => call.name === 'getDashboard').length;
    await page.evaluate(() => startApp());
    await page.waitForFunction(() => document.getElementById('status')!.hidden);
    const after = await page.evaluate(() => ({ title: document.querySelector('[data-i18n="app.title"]')!.textContent, lang: document.documentElement.lang, language: i18nLanguage, dashboardHidden: document.getElementById('dashboard')!.hidden }));
    assert.deepEqual(after, { title: before.title, lang: before.lang, language: 'th', dashboardHidden: false });
    assert.ok(calls.filter((call) => call.name === 'getDashboard').length > dashboardCalls, 'startApp went on to load the dashboard');
    assert.ok(consoleErrors.some((text) => /setLanguage failed/.test(text)), consoleErrors.join('\n'));
  } finally { await browser.close(); }
});
