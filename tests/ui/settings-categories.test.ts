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

test('category filters keep business ownership and apply type status and limit', () => {
  const context = subject();
  const rows = [
    { id:'shop_bulk',businessId:'shop-ledger-42',type:'expense',nameTh:'ซื้อสินค้า',sortOrder:2,active:true },
    { id:'shop',businessId:'shop-ledger-42',type:'income',nameTh:'ร้านค้า',sortOrder:1,active:'TRUE' },
    { id:'shop_old',businessId:'shop-ledger-42',type:'expense',nameTh:'เก่า',sortOrder:3,active:false },
    { id:'hh_food',businessId:'household',type:'expense',nameTh:'อาหาร',sortOrder:1,active:true }
  ];
  const filtered = context.filteredSettingsCategories(rows, { businessId:'shop-ledger-42',type:'expense',status:'active',limit:10 });
  assert.deepEqual(JSON.parse(JSON.stringify(filtered.map((item: { id: string }) => item.id))), ['shop_bulk']);
  assert.equal(rows[0].businessId, 'shop-ledger-42');
});

test('category labels never expose internal type and status values', () => {
  const context = subject();
  assert.equal(context.categoryTypeLabel('income'), 'รายรับ');
  assert.equal(context.categoryTypeLabel('expense'), 'รายจ่าย');
  assert.equal(context.categoryStatusLabel(true), 'ใช้งาน');
  assert.equal(context.categoryStatusLabel(false), 'เก็บถาวร');
});

test('category editor preserves every editable value', () => {
  const context = subject();
  const draft = context.categoryEditorDraft({ id:'shop_bulk',businessId:'shop-ledger-42',type:'expense',nameTh:' ซื้อสินค้า ',nameEn:' Bulk stock ',keywords:' stock, bulk ',sortOrder:4 });
  assert.deepEqual(JSON.parse(JSON.stringify(draft)), { id:'shop_bulk',businessId:'shop-ledger-42',type:'expense',nameTh:'ซื้อสินค้า',nameEn:'Bulk stock',keywords:'stock, bulk',sortOrder:4 });
});

test('category settings markup separates filters and labeled editor', () => {
  const html = fs.readFileSync(path.resolve(import.meta.dirname, '..', '..', 'dist', 'ui', 'index.html'), 'utf8');
  for (const id of ['category-filter-business','category-filter-type','category-filter-status','category-filter-limit','category-add-toggle','category-editor','category-editor-name-th','category-editor-name-en','category-editor-keywords','category-editor-save','category-editor-cancel','category-editor-status']) assert.match(html, new RegExp(`id="${id}"`));
  assert.match(html, /รูปแบบ: คั่นคำด้วยเครื่องหมายจุลภาค/);
});
