import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import '../helpers/playwright-browsers.ts';
import { chromium } from 'playwright';
import type { Page } from 'playwright';
import { clientI18nHtml } from '../helpers/client-i18n.ts';
const ui = path.resolve(import.meta.dirname, '../../dist/ui');

async function withSettings(run: (page: Page) => Promise<unknown>) {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(fs.readFileSync(path.join(ui, 'index.html'), 'utf8').replace(/<\?!=.*?\?>/g, ''));
    await page.addScriptTag({ content: clientI18nHtml.replace(/<\/?script>/g, '') });
    for (const name of ['app', 'receipt', 'settings', 'profit-loss']) {
      await page.addScriptTag({ content: fs.readFileSync(path.join(ui, name + '.html'), 'utf8').replace(/<\/?script>/g, '') });
    }
    await page.evaluate(() => {
      // Cast: a partial fixture with only the fields this test reads.
      bootstrapData = ({ user: { role: 'owner' }, businesses: [], categories: [] } as unknown as typeof bootstrapData);
      initializeSettingsUi();
      window.calls = [];
      window.replies = {
        listAiModels: { ok: true, data: { models: [
          { id: 'claude-new', label: 'Claude New', createdAt: '2026-09-01', efforts: ['low', 'medium', 'high'], thinking: 'adaptive' },
          { id: 'claude-plain', label: 'claude-plain', createdAt: '2026-01-01', efforts: [], thinking: '' }
        ] } }
      };
      // Cast: a test double that implements only what this test calls.
      apiRequest = (async (name: keyof ClientApi, args?: unknown[]) => { window.calls.push({ name, args: JSON.parse(JSON.stringify(args || [])) }); return window.replies[name] || { ok: true, data: {} }; }) as unknown as typeof apiRequest;
      // Cast: a partial fixture with only the fields this test reads.
      appState.adminData = ({ aiProviders: [{ id: 'anthropic', label: 'Anthropic', registered: true, last4: 'WXYZ' }], aiSettings: { provider: 'anthropic', model: 'claude-plain', effort: '' } } as unknown as typeof appState.adminData);
    });
    await run(page);
  } finally { await browser.close(); }
}

const select = (page: Page, id: string, value: string) => page.evaluate(([id, value]: [string, string]) => { const element = document.getElementById(id); (element! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value = value; element!.dispatchEvent(new Event('change')); }, [id, value] as [string, string]);
const click = (page: Page, id: string) => page.evaluate((id) => document.getElementById(id)!.click(), id);
const settle = (page: Page) => page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 0)));

test('AI settings list providers and models from the server and show only the key suffix', () => withSettings(async (page) => {
  await page.evaluate(() => renderAnthropicSettings(appState.adminData!.aiSettings));
  await settle(page);
  const state = await page.evaluate(() => ({
    providers: [...document.querySelectorAll('#ai-provider option')].map((option) => [(option as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value, option.textContent]),
    current: document.getElementById('ai-current-provider')!.textContent,
    key: document.getElementById('ai-key-status')!.textContent,
    models: [...document.querySelectorAll('#anthropic-model option')].map((option) => [(option as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value, option.textContent]),
    selected: (document.getElementById('anthropic-model')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value,
    effortHidden: document.getElementById('ai-effort-field')!.hidden,
    calls: window.calls
  }));
  assert.deepEqual(state.providers, [['anthropic', 'Anthropic']]);
  assert.equal(state.current, 'Anthropic');
  assert.equal(state.key, 'Anthropic · ลงทะเบียนแล้ว ••••WXYZ');
  assert.deepEqual(state.models, [['claude-new', 'Claude New (claude-new)'], ['claude-plain', 'claude-plain']]);
  assert.equal(state.selected, 'claude-plain');
  assert.equal(state.effortHidden, true);
  assert.deepEqual(state.calls, [{ name: 'listAiModels', args: [{ provider: 'anthropic', refresh: false }] }]);
}));

test('choosing a model shows only its effort levels and saving sends provider, model and effort', () => withSettings(async (page) => {
  await page.evaluate(() => renderAnthropicSettings(appState.adminData!.aiSettings));
  await settle(page);
  await select(page, 'anthropic-model', 'claude-new');
  const efforts = await page.evaluate(() => [...document.querySelectorAll('#anthropic-effort option')].map((option) => (option as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value));
  assert.deepEqual(efforts, ['low', 'medium', 'high']);
  assert.equal(await page.evaluate(() => document.getElementById('ai-effort-field')!.hidden), false);
  await select(page, 'anthropic-effort', 'medium');
  await page.evaluate(() => { window.replies.getAdminData = { ok: false, error: { message: 'x' } }; });
  // Cast: a fake event that implements only what this test calls.
  await page.evaluate(() => submitAnthropicSettings(({ preventDefault() {} } as unknown as Parameters<typeof submitAnthropicSettings>[0])));
  const save = await page.evaluate(() => window.calls.find((call) => call.name === 'updateAiSettings'));
  assert.deepEqual(save!.args, [{ provider: 'anthropic', model: 'claude-new', effort: 'medium' }]);
  await select(page, 'anthropic-model', 'claude-plain');
  // Cast: a fake event that implements only what this test calls.
  await page.evaluate(() => submitAnthropicSettings(({ preventDefault() {} } as unknown as Parameters<typeof submitAnthropicSettings>[0])));
  const plain = await page.evaluate(() => window.calls.filter((call) => call.name === 'updateAiSettings')[1]);
  assert.deepEqual(plain.args, [{ provider: 'anthropic', model: 'claude-plain', effort: '' }]);
}));

test('refresh bypasses the cache and a failed list keeps only the saved model', () => withSettings(async (page) => {
  await page.evaluate(() => renderAnthropicSettings(appState.adminData!.aiSettings));
  await settle(page);
  await page.evaluate(() => { window.replies.listAiModels = { ok: false, error: { message: 'โหลดไม่ได้' } }; });
  await click(page, 'ai-models-refresh');
  await settle(page);
  const state = await page.evaluate(() => ({
    last: window.calls[window.calls.length - 1],
    models: [...document.querySelectorAll('#anthropic-model option')].map((option) => (option as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value),
    status: document.getElementById('ai-models-status')!.textContent
  }));
  assert.deepEqual(state.last, { name: 'listAiModels', args: [{ provider: 'anthropic', refresh: true }] });
  assert.deepEqual(state.models, ['claude-plain']);
  assert.equal(state.status, 'โหลดไม่ได้');
}));

test('with no saved model the first listed model is selected', () => withSettings(async (page) => {
  await page.evaluate(() => { appState.adminData!.aiSettings = { provider: 'anthropic', model: '', effort: '' } as AdminData['aiSettings']; renderAnthropicSettings(appState.adminData!.aiSettings); });
  await settle(page);
  assert.equal(await page.evaluate(() => (document.getElementById('anthropic-model')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value), 'claude-new');
  assert.equal(await page.evaluate(() => (document.getElementById('anthropic-effort')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value), 'low');
}));

test('registering a key clears the field, shows the new suffix and reloads the model list', () => withSettings(async (page) => {
  await page.evaluate(() => renderAnthropicSettings(appState.adminData!.aiSettings));
  await settle(page);
  await page.evaluate(() => { window.replies.registerAiKey = { ok: true, data: { id: 'anthropic', label: 'Anthropic', registered: true, last4: 'ABCD', detected: true } }; });
  await page.evaluate(() => { const input = document.getElementById('ai-key-input'); (input! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value = 'sk-ant-new-ABCD'; input!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true })); });
  await settle(page);
  const state = await page.evaluate(() => ({
    register: window.calls.find((call) => call.name === 'registerAiKey'),
    saved: window.calls.some((call) => call.name === 'updateAiSettings'),
    refresh: window.calls[window.calls.length - 1],
    input: (document.getElementById('ai-key-input')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value,
    key: document.getElementById('ai-key-status')!.textContent,
    status: document.getElementById('ai-key-form-status')!.textContent
  }));
  assert.deepEqual(state.register!.args, [{ key: 'sk-ant-new-ABCD' }]);
  assert.equal(state.saved, false);
  assert.deepEqual(state.refresh, { name: 'listAiModels', args: [{ provider: 'anthropic', refresh: true }] });
  assert.equal(state.input, '');
  assert.equal(state.key, 'Anthropic · ลงทะเบียนแล้ว ••••ABCD');
  assert.equal(state.status, 'ตรวจพบว่าเป็น Anthropic · บันทึก API key แล้ว');
}));

test('a rejected key is cleared from the field and the error is shown', () => withSettings(async (page) => {
  await page.evaluate(() => renderAnthropicSettings(appState.adminData!.aiSettings));
  await settle(page);
  await page.evaluate(() => { window.replies.registerAiKey = { ok: false, error: { message: 'การยืนยันตัวตนไม่สำเร็จ' } }; });
  await page.evaluate(() => { (document.getElementById('ai-key-input')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value = 'sk-ant-bad'; });
  await click(page, 'ai-key-save');
  await settle(page);
  assert.equal(await page.evaluate(() => (document.getElementById('ai-key-input')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value), '');
  assert.equal(await page.evaluate(() => document.getElementById('ai-key-status')!.textContent), 'Anthropic · ลงทะเบียนแล้ว ••••WXYZ');
  assert.equal(await page.evaluate(() => document.getElementById('ai-key-form-status')!.textContent), 'การยืนยันตัวตนไม่สำเร็จ');
}));

test('the key field opts out of saved-password autofill and is empty while the key is checked', () => withSettings(async (page) => {
  await page.evaluate(() => renderAnthropicSettings(appState.adminData!.aiSettings));
  await settle(page);
  const result = await page.evaluate(async () => {
    const input = document.getElementById('ai-key-input');
    let during;
    // Cast: a test double that implements only what this test calls.
    apiRequest = (async (name: keyof ClientApi) => { if (name === 'registerAiKey') during = (input! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value; return { ok: true, data: { id: 'anthropic', label: 'Anthropic', registered: true, last4: 'ABCD' } }; }) as unknown as typeof apiRequest;
    (input! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value = 'sk-ant-new-ABCD';
    await submitAiKey();
    return { autocomplete: input!.getAttribute('autocomplete'), during, after: (input! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value };
  });
  assert.deepEqual(result, { autocomplete: 'new-password', during: '', after: '' });
}));

const twoProviders = () => [{ id: 'anthropic', label: 'Anthropic', registered: true, last4: 'WXYZ' }, { id: 'gemini', label: 'Google Gemini', registered: false, last4: '' }];

test('only registered providers can be chosen for use and each registered key shows its suffix', () => withSettings(async (page) => {
  await page.evaluate((providers) => { appState.adminData!.aiProviders = providers; renderAnthropicSettings(appState.adminData!.aiSettings); }, twoProviders());
  await settle(page);
  const state = await page.evaluate(() => ({
    use: [...document.querySelectorAll('#ai-provider option')].map((option) => (option as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value),
    keys: [...document.querySelectorAll('#ai-key-status li')].map((item) => item.textContent),
    manualHidden: document.getElementById('ai-key-provider-field')!.hidden
  }));
  assert.deepEqual(state, { use: ['anthropic'], keys: ['Anthropic · ลงทะเบียนแล้ว ••••WXYZ'], manualHidden: true });
}));

test('a detected key for another provider is registered without changing the provider in use', () => withSettings(async (page) => {
  await page.evaluate((providers) => { appState.adminData!.aiProviders = providers; renderAnthropicSettings(appState.adminData!.aiSettings); }, twoProviders());
  await settle(page);
  const state = await page.evaluate(async () => {
    window.replies.registerAiKey = { ok: true, data: { id: 'gemini', label: 'Google Gemini', registered: true, last4: 'I-OA', detected: true } };
    window.calls = [];
    (document.getElementById('ai-key-input')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value = 'AIza-new-I-OA';
    await submitAiKey();
    return {
      args: window.calls[0].args, status: document.getElementById('ai-key-form-status')!.textContent,
      use: [...document.querySelectorAll('#ai-provider option')].map((option) => (option as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value), selected: (document.getElementById('ai-provider')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value,
      keys: [...document.querySelectorAll('#ai-key-status li')].map((item) => item.textContent), calls: window.calls.length
    };
  });
  assert.deepEqual(state.args, [{ key: 'AIza-new-I-OA' }]);
  assert.equal(state.status, 'ตรวจพบว่าเป็น Google Gemini · บันทึก API key แล้ว');
  assert.deepEqual(state.use, ['anthropic', 'gemini']);
  assert.equal(state.selected, 'anthropic');
  assert.deepEqual(state.keys, ['Anthropic · ลงทะเบียนแล้ว ••••WXYZ', 'Google Gemini · ลงทะเบียนแล้ว ••••I-OA']);
  assert.equal(state.calls, 1);
}));

test('an undetectable key shows the manual provider choice and the next submit sends it', () => withSettings(async (page) => {
  await page.evaluate(() => renderAnthropicSettings(appState.adminData!.aiSettings));
  await settle(page);
  const state = await page.evaluate(async () => {
    window.replies.registerAiKey = { ok: false, error: { code: 'AI_PROVIDER_UNKNOWN', message: 'ระบุผู้ให้บริการจาก API key ไม่ได้ กรุณาเลือกผู้ให้บริการ' } };
    window.calls = [];
    const input = document.getElementById('ai-key-input');
    (input! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value = 'odd-key';
    await submitAiKey();
    const shown = !document.getElementById('ai-key-provider-field')!.hidden;
    const message = document.getElementById('ai-key-form-status')!.textContent;
    window.replies.registerAiKey = { ok: true, data: { id: 'anthropic', label: 'Anthropic', registered: true, last4: '-key', detected: false } };
    (document.getElementById('ai-key-provider')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value = 'anthropic';
    (input! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value = 'odd-key';
    await submitAiKey();
    return { shown, message, input: (input! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value, second: window.calls.filter((call) => call.name === 'registerAiKey')[1].args, hiddenAgain: document.getElementById('ai-key-provider-field')!.hidden, status: document.getElementById('ai-key-form-status')!.textContent };
  });
  assert.equal(state.shown, true);
  assert.equal(state.message, 'ระบุผู้ให้บริการจาก API key ไม่ได้ กรุณาเลือกผู้ให้บริการ');
  assert.equal(state.input, '');
  assert.deepEqual(state.second, [{ key: 'odd-key', provider: 'anthropic' }]);
  assert.equal(state.hiddenAgain, true);
  assert.equal(state.status, 'บันทึก API key แล้ว');
}));

test('with no registered key the provider in use is empty and saving is disabled', () => withSettings(async (page) => {
  // Cast: a partial fixture with only the fields this test reads.
  await page.evaluate(() => { appState.adminData!.aiProviders = [{ id: 'anthropic', label: 'Anthropic', registered: false, last4: '' }]; renderAnthropicSettings(({} as unknown as Parameters<typeof renderAnthropicSettings>[0])); });
  await settle(page);
  const state = await page.evaluate(() => ({ use: document.querySelectorAll('#ai-provider option').length, keys: document.getElementById('ai-key-status')!.textContent, save: (document.getElementById('anthropic-settings-save')! as HTMLButtonElement | HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).disabled }));
  assert.deepEqual(state, { use: 0, keys: 'ยังไม่มี API key ที่ลงทะเบียน', save: true });
}));

test('the manual provider choice starts unselected and the key cannot be sent until a provider is chosen', () => withSettings(async (page) => {
  await page.evaluate(() => renderAnthropicSettings(appState.adminData!.aiSettings));
  await settle(page);
  const state = await page.evaluate(async () => {
    window.replies.registerAiKey = { ok: false, error: { code: 'AI_PROVIDER_UNKNOWN', message: 'ระบุผู้ให้บริการจาก API key ไม่ได้ กรุณาเลือกผู้ให้บริการ' } };
    const input = document.getElementById('ai-key-input');
    const button = document.getElementById('ai-key-save');
    const choice = document.getElementById('ai-key-provider');
    (input! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value = 'odd-key';
    await submitAiKey();
    const first = { value: (choice! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value, label: (choice! as HTMLSelectElement).options[(choice! as HTMLSelectElement).selectedIndex].textContent, disabled: (button! as HTMLButtonElement | HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).disabled };
    window.calls = [];
    (input! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value = 'odd-key';
    input!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    const blocked = { calls: window.calls.length, input: (input! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value, status: document.getElementById('ai-key-form-status')!.textContent };
    (choice! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value = 'anthropic';
    choice!.dispatchEvent(new Event('change'));
    return { first, blocked, enabled: !(button! as HTMLButtonElement | HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).disabled };
  });
  assert.deepEqual(state.first, { value: '', label: 'กรุณาเลือก', disabled: true });
  assert.deepEqual(state.blocked, { calls: 0, input: 'odd-key', status: 'กรุณาเลือกผู้ให้บริการ' });
  assert.equal(state.enabled, true);
}));

test('a custom URL key shows the warning, rejects local or non-https URLs while typing and sends the URL with the key', () => withSettings(async (page) => {
  await page.evaluate(() => { appState.adminData!.aiProviders = [{ id: 'anthropic', label: 'Anthropic', registered: true, last4: 'WXYZ' }, { id: 'openai', label: 'OpenAI', registered: false, last4: '' }, { id: 'custom', label: 'URL ที่กำหนดเอง', registered: false, last4: '' }]; renderAnthropicSettings(appState.adminData!.aiSettings); });
  await settle(page);
  const state = await page.evaluate(async () => {
    const field = document.getElementById('ai-key-custom-field');
    const url = document.getElementById('ai-key-base-url');
    const button = document.getElementById('ai-key-save');
    const error = document.getElementById('ai-key-base-url-error');
    const manualOptions = [...document.querySelectorAll('#ai-key-provider option')].map((option) => (option as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value);
    const hiddenBefore = field!.hidden;
    const box = document.getElementById('ai-key-custom');
    (box! as HTMLInputElement).checked = true; box!.dispatchEvent(new Event('change'));
    const shown = !field!.hidden;
    const warning = field!.querySelector('.ai-key-warning')!.textContent;
    const checks = [];
    for (const value of ['http://llm.example.com/v1', 'https://localhost:8080/v1', 'https://127.0.0.1/v1', 'https://192.168.1.5/v1', 'https://10.1.2.3', 'https://llm.example.com/v1']) {
      (url! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value = value; url!.dispatchEvent(new Event('input'));
      checks.push([value, (button! as HTMLButtonElement | HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).disabled, error!.textContent]);
    }
    window.replies.registerAiKey = { ok: true, data: { id: 'custom', label: 'URL ที่กำหนดเอง', registered: true, last4: 'EEEE', detected: false, baseUrl: 'https://llm.example.com/v1' } };
    window.calls = [];
    (document.getElementById('ai-key-input')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value = 'sk-proxy-EEEE';
    await submitAiKey();
    return { manualOptions, hiddenBefore, shown, warning, checks, args: window.calls[0].args, keys: [...document.querySelectorAll('#ai-key-status li')].map((item) => item.textContent), hiddenAfter: field!.hidden, checked: (box! as HTMLInputElement).checked, url: (url! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value, input: (document.getElementById('ai-key-input')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value };
  });
  assert.deepEqual(state.manualOptions, ['', 'anthropic', 'openai']);
  assert.equal(state.hiddenBefore, true);
  assert.equal(state.shown, true);
  assert.equal(state.warning, 'API key จะถูกส่งไปยัง URL ที่กรอก');
  const message = 'URL ต้องขึ้นต้นด้วย https:// และต้องไม่ใช่ localhost หรือที่อยู่ IP ภายใน';
  assert.deepEqual(state.checks, [
    ['http://llm.example.com/v1', true, message], ['https://localhost:8080/v1', true, message], ['https://127.0.0.1/v1', true, message],
    ['https://192.168.1.5/v1', true, message], ['https://10.1.2.3', true, message], ['https://llm.example.com/v1', false, '']
  ]);
  assert.deepEqual(state.args, [{ key: 'sk-proxy-EEEE', provider: 'custom', baseUrl: 'https://llm.example.com/v1' }]);
  assert.deepEqual(state.keys, ['Anthropic · ลงทะเบียนแล้ว ••••WXYZ', 'URL ที่กำหนดเอง (https://llm.example.com/v1) · ลงทะเบียนแล้ว ••••EEEE']);
  assert.equal(state.hiddenAfter, true);
  assert.equal(state.checked, false);
  assert.equal(state.url, '');
  assert.equal(state.input, '');
}));

test('the AI form is split into key registration and AI choice, and old messages clear when another action starts', () => withSettings(async (page) => {
  await page.evaluate(() => renderAnthropicSettings(appState.adminData!.aiSettings));
  await settle(page);
  const state = await page.evaluate(async () => {
    const keyStatus = document.getElementById('ai-key-form-status');
    const saveStatus = document.getElementById('anthropic-settings-status');
    const titles = [...document.querySelectorAll('#anthropic-settings-form .ai-part-title')].map((item) => item.textContent);
    const order = [...document.querySelectorAll('#anthropic-settings-form .ai-part-title, #ai-key-save, #ai-provider, #anthropic-settings-save')].map((item) => item.id || item.textContent);
    const steps = [];
    window.replies.registerAiKey = { ok: false, error: { code: 'AI_KEY_INVALID', message: 'API key ไม่ถูกต้อง กรุณาตรวจสอบ API key' } };
    (document.getElementById('ai-key-input')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value = 'sk-ant-wrong-0000';
    await submitAiKey();
    steps.push([keyStatus!.textContent, saveStatus!.textContent]);
    window.replies.updateAiSettings = { ok: true, data: {} };
    window.replies.getAdminData = { ok: false, error: { message: '' } };
    await submitAnthropicSettings(new Event('submit'));
    steps.push([keyStatus!.textContent, saveStatus!.textContent]);
    const input = document.getElementById('ai-key-input');
    (input! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value = 's'; input!.dispatchEvent(new Event('input'));
    steps.push([keyStatus!.textContent, saveStatus!.textContent]);
    keyStatus!.textContent = 'old key message';
    document.getElementById('ai-provider')!.dispatchEvent(new Event('change'));
    steps.push([keyStatus!.textContent, saveStatus!.textContent]);
    return { titles, order, steps };
  });
  assert.deepEqual(state.titles, ['1. ลงทะเบียน API key', '2. เลือก AI ที่ใช้งาน']);
  assert.deepEqual(state.order, ['1. ลงทะเบียน API key', 'ai-key-save', '2. เลือก AI ที่ใช้งาน', 'ai-provider', 'anthropic-settings-save']);
  assert.deepEqual(state.steps, [
    ['API key ไม่ถูกต้อง กรุณาตรวจสอบ API key', ''],
    ['', 'ทดสอบสำเร็จและบันทึกแล้ว'],
    ['', ''],
    ['', '']
  ]);
}));

test('hidden parts of the API key block stay hidden with the page styles applied', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const html = fs.readFileSync(path.join(ui, 'index.html'), 'utf8').replace("<?!= include_('ui/styles'); ?>", fs.readFileSync(path.join(ui, 'styles.html'), 'utf8')).replace(/<\?!=.*?\?>/g, '');
    await page.setContent(html);
    const display = await page.evaluate(() => {
      (document.querySelector('[data-settings-section="ai"]')! as HTMLElement).hidden = false;
      return ['ai-key-provider-field', 'ai-key-custom-field'].map((id) => getComputedStyle(document.getElementById(id)!).display);
    });
    assert.deepEqual(display, ['none', 'none']);
  } finally { await browser.close(); }
});

test('the AI tab uses the app buttons: a secondary key button beside the key field and a spinning icon button to refresh models', () => withSettings(async (page) => {
  await page.addStyleTag({ content: fs.readFileSync(path.join(ui, 'styles.html'), 'utf8').replace(/<\/?style>/g, '') });
  await page.evaluate(() => { appState.adminData!.aiProviders.push({ id: 'gemini', label: 'Google Gemini', registered: true, last4: 'AB12' }); document.getElementById('settings-screen')!.hidden = false; selectSettingsSection('ai'); renderAnthropicSettings(appState.adminData!.aiSettings); });
  await settle(page);
  const cards = await page.evaluate(() => [...document.querySelectorAll('#ai-key-status li')].map((item) => [item.querySelector('.ai-key-name')!.textContent, item.querySelector('.ai-key-meta')!.textContent, (item as HTMLElement).dataset.active]));
  assert.deepEqual(cards, [['Anthropic', 'ลงทะเบียนแล้ว ••••WXYZ', 'true'], ['Google Gemini', 'ลงทะเบียนแล้ว ••••AB12', 'false']]);
  const look = await page.evaluate(() => {
    const box = (id: string) => document.getElementById(id)!.getBoundingClientRect();
    const refresh = document.getElementById('ai-models-refresh');
    return {
      keyClass: document.getElementById('ai-key-save')!.className,
      sameRow: Math.abs(box('ai-key-input').top - box('ai-key-save').top) < 1 && Math.abs(box('ai-key-input').height - box('ai-key-save').height) < 1,
      besideModel: Math.abs(box('anthropic-model').top - box('ai-models-refresh').top) < 1 && box('ai-models-refresh').left > box('anthropic-model').right,
      refresh: [refresh!.title, refresh!.getAttribute('aria-label'), refresh!.textContent.trim()]
    };
  });
  assert.equal(look.keyClass, 'secondary-button');
  assert.equal(look.sameRow, true, 'key row');
  assert.equal(look.besideModel, true, 'refresh beside model');
  assert.deepEqual(look.refresh, ['อัปเดตรายการโมเดล', 'อัปเดตรายการโมเดล', '↻']);

  // While models load the icon is disabled and spins; it works again afterwards and still asks for a fresh list.
  let release;
  await page.exposeFunction('__hold', () => new Promise((resolve) => { release = resolve; }));
  await page.evaluate(() => { const original = apiRequest; apiRequest = async (name, args) => { if (name === 'listAiModels') await window.__hold(); return original(name, args); }; });
  await click(page, 'ai-models-refresh');
  const busy = await page.evaluate(() => [(document.getElementById('ai-models-refresh')! as HTMLButtonElement | HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).disabled, getComputedStyle(document.querySelector('#ai-models-refresh span')!).animationName, document.getElementById('ai-models-status')!.textContent]);
  assert.deepEqual(busy, [true, 'ai-spin', 'กำลังโหลดรายการโมเดล...']);
  release!();
  await page.waitForFunction(() => !(document.getElementById('ai-models-refresh')! as HTMLButtonElement | HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).disabled);
  assert.deepEqual(await page.evaluate(() => window.calls.filter((call) => call.name === 'listAiModels').slice(-1)[0].args), [{ provider: 'anthropic', refresh: true }]);

  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    const state = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth <= window.innerWidth, keyLines: Math.round(document.getElementById('ai-key-save')!.getBoundingClientRect().height) }));
    assert.equal(state.scroll, true, String(width));
    assert.equal(state.keyLines, 44, String(width));
  }
}));
