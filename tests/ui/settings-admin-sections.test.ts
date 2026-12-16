import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { loadClientI18n } from '../helpers/client-i18n.ts';

function subject() {
  const source = fs.readFileSync(path.resolve(import.meta.dirname, '..', '..', 'dist', 'ui', 'settings.html'), 'utf8').replace(/<\/?script>/g, '');
  const context = vm.createContext({ console });loadClientI18n(context);
  vm.runInContext(source, context);
  return context;
}

test('user roles and states have Thai labels', () => {
  const context = subject();
  assert.equal(context.userRoleLabel('owner'), 'เจ้าของ');
  assert.equal(context.userRoleLabel('member'), 'สมาชิก');
  assert.equal(context.userStatusLabel(true), 'ใช้งาน');
  assert.equal(context.userStatusLabel(false), 'ปิดใช้งาน');
});

test('business user and AI sections use labeled expandable forms', () => {
  const html = fs.readFileSync(path.resolve(import.meta.dirname, '..', '..', 'dist', 'ui', 'index.html'), 'utf8');
  for (const id of ['business-add-toggle','business-editor','business-form-status','user-add-toggle','user-editor','user-form-status','anthropic-current-model','anthropic-current-effort','anthropic-model','anthropic-effort','anthropic-settings-status','ai-provider','ai-current-provider','ai-key-status','ai-key-save','ai-models-refresh','ai-effort-field']) assert.match(html, new RegExp(`id="${id}"`));
  // One summary line of the saved provider, model and effort (the three cards repeated part 2).
  assert.match(html, /<p class="ai-current"><span data-i18n="settings.aiCurrent">ใช้งานอยู่:<\/span> <strong id="ai-current-provider">/);
  // The key field is write-only: a masked input that the page never fills from server data.
  assert.match(html, /<input id="ai-key-input" type="password" autocomplete="new-password"[^>]*>/);
  assert.doesNotMatch(html.match(/<input id="ai-key-input"[^>]*>/)![0], /value=/);
});

test('settings CSS protects long emails and aligns action groups', () => {
  const css = fs.readFileSync(path.resolve(import.meta.dirname, '..', '..', 'dist', 'ui', 'styles.html'), 'utf8');
  assert.match(css, /\.settings-email[^}]*overflow-wrap:anywhere/);
  assert.match(css, /\.settings-actions/);
});
