const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const ui = path.resolve(__dirname, '..', '..', 'src', 'ui');

test('a saved receipt shows Drive\'s thumbnail of the file instead of the viewer page link', () => {
  const context = vm.createContext({ console, Intl, Date, setTimeout, clearTimeout });
  vm.runInContext(fs.readFileSync(path.join(ui, 'app.html'), 'utf8').replace(/<\/?script>/g, ''), context);
  assert.equal(context.receiptThumbnailUrl('https://drive.google.com/file/d/1AbC-d_9/view?usp=drivesdk'), 'https://drive.google.com/thumbnail?id=1AbC-d_9&sz=w1000');
  assert.equal(context.receiptThumbnailUrl('https://drive.google.com/open?id=XyZ_1'), 'https://drive.google.com/thumbnail?id=XyZ_1&sz=w1000');
  assert.equal(context.receiptThumbnailUrl('data:image/jpeg;base64,AAAA'), 'data:image/jpeg;base64,AAAA');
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
