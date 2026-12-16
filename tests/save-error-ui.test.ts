import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { loadClientI18n } from './helpers/client-i18n.ts';

const appSource = fs.readFileSync(path.resolve(import.meta.dirname, '../dist/ui/app.html'), 'utf8').replace(/<\/?script>/g, '');

test('receipt storage access failure names the save stage and is not presented as a retryable network error', () => {
  const context = vm.createContext({ console, Intl, Date, setTimeout, clearTimeout });loadClientI18n(context);
  vm.runInContext(appSource, context);

  const failure = context.saveFailurePresentation({
    code: 'RECEIPT_STORAGE_ACCESS',
    message: 'ไม่สามารถเข้าถึงโฟลเดอร์เก็บรูปใบเสร็จได้ กรุณาติดต่อเจ้าของ'
  });

  assert.equal(failure.retryable, false);
  assert.equal(failure.stage, 'บันทึกรูปใบเสร็จ');
  assert.match(failure.message, /RECEIPT_STORAGE_ACCESS/);
});

test('save failure is rendered both at the form summary and next to the save action', () => {
  const elements = {
    'form-errors': { hidden: true, textContent: '' },
    'form-save-error': { hidden: true, textContent: '', dataset: {} }
  };
  const context = vm.createContext({
    console, Intl, Date, setTimeout, clearTimeout,
    document: { addEventListener() {}, getElementById(id: keyof typeof elements) { return elements[id]; } }
  });loadClientI18n(context);
  vm.runInContext(appSource, context);

  context.renderSaveFailure({ code: 'RECEIPT_STORAGE_ACCESS', message: 'safe message' });

  assert.equal(elements['form-errors'].hidden, false);
  assert.equal(elements['form-save-error'].hidden, false);
  assert.match(elements['form-save-error'].textContent, /บันทึกรูปใบเสร็จ/);
  assert.match(elements['form-save-error'].textContent, /RECEIPT_STORAGE_ACCESS/);
});

test('transaction form provides a dedicated save error region beside the action buttons', () => {
  const html = fs.readFileSync(path.resolve(import.meta.dirname, '../dist/ui/index.html'), 'utf8');
  assert.match(html, /id="form-save-error"[^>]*role="alert"/);
  assert.ok(html.indexOf('id="form-save-error"') < html.indexOf('id="form-save"'));
});

test('a full Drive keeps the receipt-image stage and shows the storage message', () => {
  const context = vm.createContext({ console, Intl, Date, setTimeout, clearTimeout });loadClientI18n(context);
  vm.runInContext(appSource, context);
  const failure = context.saveFailurePresentation({ code: 'RECEIPT_STORAGE_QUOTA', message: 'พื้นที่ Google Drive ของบัญชีคุณเต็มแล้ว กรุณาลบไฟล์ที่ไม่ใช้หรือเพิ่มพื้นที่ แล้วลองบันทึกอีกครั้ง' });
  assert.match(failure.message, /^ขั้นตอน: บันทึกรูปใบเสร็จ · พื้นที่ Google Drive ของบัญชีคุณเต็มแล้ว/);
  assert.match(failure.message, /RECEIPT_STORAGE_QUOTA/);
});
