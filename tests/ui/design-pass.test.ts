import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';

const ui = path.resolve(import.meta.dirname, '..', '..', 'dist', 'ui');

test('saved receipt images never load from drive.google.com directly (iOS blocks its third-party cookies in the app frame)', () => {
  for (const file of ['app.html', 'receipt.html', 'index.html']) assert.doesNotMatch(fs.readFileSync(path.join(ui, file), 'utf8'), /drive\.google\.com\/thumbnail/, file);
});

test('every button in the page belongs to the shared button family', () => {
  const html = fs.readFileSync(path.join(ui, 'index.html'), 'utf8');
  for (const id of ['receipt-select', 'receipt-capture', 'receipt-analyze', 'receipt-add-item', 'ai-key-save']) assert.match(html, new RegExp(`id="${id}" class="secondary-button"`), id);
  assert.match(html, /id="receipt-remove" class="danger-button"/);
  assert.match(html, /class="danger danger-button" id="form-delete"/);
  // Amounts are not written as Baht in the HTML; they follow the currency once data loads.
  assert.doesNotMatch(html, /฿0/);
  const css = fs.readFileSync(path.join(ui, 'styles.html'), 'utf8');
  assert.match(css, /--control-height:44px/);
  assert.match(css, /\.app-shell\[data-screen=form\] \.dashboard-chrome/);
});
