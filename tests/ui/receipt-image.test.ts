import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { loadClientI18n } from '../helpers/client-i18n.ts';

function subject(globals={}){const f=path.resolve(import.meta.dirname,'..','..','dist', 'ui','receipt.html');if(!fs.existsSync(f))return{};const c=vm.createContext(globals);loadClientI18n(c);vm.runInContext(fs.readFileSync(f,'utf8').replace(/<\/?script>/g,''),c);return c;}

function receiptUiHarness(){
  const listeners: Record<string, () => unknown>={};
  // clicks is counted by click().
  function element(id: string){return{id,value:'',files:[] as { name: string }[],hidden:false,clicks:undefined as number|undefined,addEventListener(type: string,handler: () => unknown){listeners[id+':'+type]=handler;},click(){this.clicks=(this.clicks||0)+1;},removeAttribute(){}};}
  const ids=['receipt-select','receipt-capture','receipt-file','receipt-camera-file','receipt-preview','receipt-remove','receipt-analyze','receipt-business-hint','form-business','receipt-add-item','receipt-advanced','form-errors'];
  const elements=Object.fromEntries(ids.map(id=>[id,element(id)]));
  const document={getElementById(id: string){return elements[id]||null;},querySelector(){return null;}};
  const context=subject({document,formValue(){return '';}});
  context.renderReceiptPreview=function(){};
  context.renderReceiptDetails=function(){};
  return{context,elements,listeners};
}

test('photo picker and camera use separate file inputs with capture only on the camera',()=>{
  const html=fs.readFileSync(path.resolve(import.meta.dirname,'..','..','dist', 'ui','index.html'),'utf8');
  const picker=html.match(/<input id="receipt-file"[^>]*>/)![0];
  const camera=html.match(/<input id="receipt-camera-file"[^>]*>/)![0];
  assert.doesNotMatch(picker,/\bcapture=/);
  assert.match(camera,/\bcapture="environment"/);
});

test('photo and camera buttons open their own inputs and share selection handling',async()=>{
  const{context,elements,listeners}=receiptUiHarness();
  const seen: string[]=[];
  context.preprocessReceiptImage=async (file: { name: string })=>{seen.push(file.name);return{previewUrl:file.name};};
  context.initializeReceiptUi();
  listeners['receipt-select:click']();listeners['receipt-capture:click']();
  assert.equal(elements['receipt-file'].clicks,1);assert.equal(elements['receipt-camera-file'].clicks,1);
  elements['receipt-file'].files=[{name:'library.jpg'}];await listeners['receipt-file:change']();
  elements['receipt-camera-file'].files=[{name:'camera.jpg'}];await listeners['receipt-camera-file:change']();
  assert.deepEqual(seen,['library.jpg','camera.jpg']);
  // A second image is added after the first (up to three), not swapped in.
  assert.deepEqual(Array.from(context.receiptImageState.images,(image: { previewUrl: string })=>image.previewUrl),['library.jpg','camera.jpg']);
  assert.equal(context.receiptImageState.previewUrl,'library.jpg');
});

test('cancel keeps the current image and clear resets both file inputs',async()=>{
  const{context,elements,listeners}=receiptUiHarness();
  context.initializeReceiptUi();
  context.receiptImageState={previewUrl:'existing'};
  await listeners['receipt-camera-file:change']();
  assert.equal(context.receiptImageState.previewUrl,'existing');
  elements['receipt-file'].value='library';elements['receipt-camera-file'].value='camera';
  context.clearReceiptImage();
  assert.equal(elements['receipt-file'].value,'');assert.equal(elements['receipt-camera-file'].value,'');
});

test('a later selection discards an older conversion result',async()=>{
  const{context,elements,listeners}=receiptUiHarness();
  const resolvers: Record<string, (value: unknown) => void>={};
  context.preprocessReceiptImage=(file: { name: string })=>new Promise(resolve=>{resolvers[file.name]=resolve;});
  context.initializeReceiptUi();
  elements['receipt-file'].files=[{name:'older.jpg'}];const older=listeners['receipt-file:change']();
  elements['receipt-camera-file'].files=[{name:'newer.jpg'}];const newer=listeners['receipt-camera-file:change']();
  resolvers['newer.jpg']({previewUrl:'newer.jpg'});await newer;
  resolvers['older.jpg']({previewUrl:'older.jpg'});await older;
  assert.equal(context.receiptImageState.previewUrl,'newer.jpg');
});

test('opening either input clears its value so the same file can be selected again',()=>{
  const{context,elements,listeners}=receiptUiHarness();
  context.initializeReceiptUi();
  elements['receipt-file'].value='same-file';elements['receipt-camera-file'].value='same-file';
  listeners['receipt-select:click']();listeners['receipt-capture:click']();
  assert.equal(elements['receipt-file'].value,'');assert.equal(elements['receipt-camera-file'].value,'');
});

test('shipping confirmation excludes a fully discounted ledger when another ledger has a positive basis', () => {
  const c = subject();
  const state = c.createReceiptDetailState({ receiptSummary: {
    paymentTotalSatang: 150, orderDiscountSatang: 100, shippingFeeSatang: 50, shippingDiscountSatang: 0,
    couponScope: 'selected_products', paymentStatus: 'confirmed'
  }, shippingAllocation: { version: 1, categoryByBusiness: { workshop: 'ws_materials' }, zeroBasisBusinessId: '' },
  items: [{ name: 'A', businessId: 'household', categoryId: 'hh_food', finalAmountSatang: 100, orderDiscountEligible: true },
    { name: 'B', businessId: 'workshop', categoryId: 'ws_materials', finalAmountSatang: 100, orderDiscountEligible: false }]
  }, 'household');
  assert.equal(c.validateReceiptDetailState(state).valid, true);
  assert.deepEqual(Array.from(c.receiptShippingBusinesses_(state)), ['workshop']);
});
test('image validation accepts jpeg/png up to 10MB only',()=>{const c=subject();assert.equal(typeof c.validateImageFileMeta,'function');assert.equal(c.validateImageFileMeta({type:'image/jpeg',size:10*1024*1024}),null);assert.equal(c.validateImageFileMeta({type:'image/gif',size:10}),'ไฟล์รูปไม่ถูกต้อง');assert.equal(c.validateImageFileMeta({type:'image/png',size:10*1024*1024+1}),'ไฟล์รูปไม่ถูกต้อง');});
test('fitImageDimensions preserves ratio and never enlarges',()=>{const c=subject();assert.deepEqual(JSON.parse(JSON.stringify(c.fitImageDimensions(3200,1600,1600))),{width:1600,height:800});assert.deepEqual(JSON.parse(JSON.stringify(c.fitImageDimensions(800,1200,1600))),{width:800,height:1200});});
test('receipt analysis values preserve fields for confirmation',()=>{const c=subject();assert.deepEqual(JSON.parse(JSON.stringify(c.receiptAnalysisFormValues({type:'expense',date:null,amount:20,categoryId:'hh_food',vendor:'ร้าน'}))),{type:'expense',date:'',amount:'20',categoryId:'hh_food',vendor:'ร้าน'});});
test('attachReceiptPayload marks a confirmed photo transaction',()=>{const c=subject();const result=c.attachReceiptPayload({inputMethod:'manual'},{base64:'abc',mimeType:'image/jpeg',analysis:{confidence:.8,model:'model'}});assert.equal(result.inputMethod,'photo');assert.deepEqual(JSON.parse(JSON.stringify(result.image)),{base64:'abc',mimeType:'image/jpeg'});assert.equal(result.aiConfidence,.8);assert.equal(result.aiModel,'model');});
test('receipt detail state defaults optional values and can add and remove items',()=>{const c=subject();const state=c.createReceiptDetailState({receiptSummary:{paymentTotalSatang:1000,receiptDiscountSatang:0,receiptTaxSatang:0,receiptTaxMode:'none',roundingSatang:0},items:[{name:'A',quantity:null,unitPriceSatang:null,discountSatang:null,taxSatang:null,taxMode:'unknown',categoryId:'hh_other',finalAmountSatang:1000}]});assert.equal(state.items[0].quantity,1);c.addReceiptItem(state,'hh_other');assert.equal(state.items.length,2);c.removeReceiptItem(state,0);assert.equal(state.items.length,1);});
test('receipt detail recalculation reports mismatch without inventing adjustments',()=>{const c=subject();const result=c.calculateReceiptDetailState({receiptSummary:{paymentTotalSatang:1000,receiptDiscountSatang:100,receiptTaxSatang:0,receiptTaxMode:'none',roundingSatang:0},items:[{finalAmountSatang:1000}]});assert.deepEqual(JSON.parse(JSON.stringify(result)),{itemSubtotalSatang:1000,netShippingSatang:0,calculatedTotalSatang:900,differenceSatang:100,reconciliationStatus:'mismatch'});});
test('attachReceiptPayload includes edited details and mismatch confirmation',()=>{const c=subject();const detail={receiptSummary:{paymentTotalSatang:1000},items:[{name:'A'}],confirmMismatch:true};const result=c.attachReceiptPayload({inputMethod:'manual'},{base64:'abc',mimeType:'image/jpeg',analysis:{confidence:.8,model:'model'},detailState:detail});assert.equal(result.receiptSummary.paymentTotalSatang,1000);assert.equal(result.items.length,1);assert.equal(result.confirmMismatch,true);});
test('normalization defaults blank optional values without treating zero as missing',()=>{const c=subject();const state=c.createReceiptDetailState({receiptSummary:{paymentTotalSatang:10000,receiptDiscountSatang:null,receiptTaxSatang:'',receiptTaxMode:'unknown',roundingSatang:null},items:[{name:'A',quantity:'',unitPriceSatang:null,discountSatang:null,taxSatang:'',taxMode:'unknown',businessId:'household',categoryId:'hh_food',finalAmountSatang:10000}]},'household');assert.equal(state.receiptSummary.receiptDiscountSatang,0);assert.equal(state.receiptSummary.receiptTaxSatang,0);assert.equal(state.receiptSummary.roundingSatang,0);assert.equal(state.receiptSummary.receiptTaxMode,'none');assert.equal(state.items[0].quantity,1);assert.equal(state.items[0].discountSatang,0);assert.equal(state.items[0].taxSatang,0);assert.equal(state.items[0].taxMode,'none');assert.equal(state.items[0].unitPriceSatang,null);});
test('normalization never derives a unit price from the final line amount',()=>{const c=subject();const exact=c.normalizeReceiptItem_({quantity:2,unitPriceSatang:null,discountSatang:null,taxSatang:null,finalAmountSatang:10000},'household');const fraction=c.normalizeReceiptItem_({quantity:3,unitPriceSatang:null,discountSatang:0,taxSatang:0,finalAmountSatang:10000},'household');assert.equal(exact.unitPriceSatang,null);assert.equal(fraction.unitPriceSatang,null);});
test('validation returns Thai errors for only the required item fields',()=>{const c=subject();const result=c.validateReceiptDetailState({receiptSummary:{paymentTotalSatang:1000,receiptDiscountSatang:0,receiptTaxSatang:0,receiptTaxMode:'none',roundingSatang:0},items:[{name:'',quantity:1,discountSatang:0,taxSatang:0,taxMode:'none',businessId:'',categoryId:'',finalAmountSatang:null}]});assert.equal(result.valid,false);assert.equal(result.errors['items.0.name'],'กรุณากรอกชื่อสินค้า');assert.equal(result.errors['items.0.businessId'],'กรุณาเลือกบัญชี');assert.equal(result.errors['items.0.categoryId'],'กรุณาเลือกหมวดหมู่');assert.equal(result.errors['items.0.finalAmountSatang'],'กรุณากรอกยอดสุทธิสินค้า');assert.equal(result.errors['items.0.discountSatang'],undefined);assert.equal(result.errors['items.0.taxSatang'],undefined);});
test('item business defaults from the header and controls category candidates',()=>{const c=subject();const state=c.createReceiptDetailState({receiptSummary:{},items:[{name:'A',businessId:null,categoryId:'',finalAmountSatang:100}]},'workshop');assert.equal(state.items[0].businessId,'workshop');const categories=[{id:'hh_food',businessId:'household',type:'expense'},{id:'ws_materials',businessId:'workshop',type:'expense'}];assert.deepEqual(JSON.parse(JSON.stringify(c.receiptItemCategories_(categories,'workshop','expense'))),[categories[1]]);});
test('saved receipt detail restores the shared summary and all business items',()=>{const c=subject();const state=c.receiptStateFromSavedDetail({receipt:{paymentTotalSatang:15000,receiptDiscountSatang:0,receiptTaxSatang:0,receiptTaxMode:'none',roundingSatang:0},items:[{name:'Home',businessId:'household',categoryId:'hh_food',finalAmountSatang:10000},{name:'Feed',businessId:'workshop',categoryId:'ws_materials',finalAmountSatang:5000}]},'household');assert.equal(state.receiptSummary.paymentTotalSatang,15000);assert.deepEqual(state.items.map((x: ReceiptLineItem)=>x.businessId),['household','workshop']);});
test('clear single-ledger order defaults coupon targets and unique shipping category',()=>{const c=subject();const state=c.createReceiptDetailState({receiptSummary:{paymentTotalSatang:28100,orderDiscountSatang:7800,shippingFeeSatang:7700,shippingDiscountSatang:3800,couponScope:'all_products',paymentStatus:'confirmed'},items:[{name:'Shop',quantity:4,unitPriceSatang:8000,finalAmountSatang:32000,businessId:'shop',categoryId:'shop_stock'}]},'shop');c.applyReceiptConfirmationDefaults_(state,{selectedBusinessId:'shop',selectedCategoryId:'shop_stock',type:'expense',categories:[{id:'shop_stock',businessId:'shop',type:'expense',active:true,nameTh:'ซื้อสินค้า',nameEn:'Bulk stock',keywords:'stock'},{id:'shop_shipping',businessId:'shop',type:'expense',active:true,nameTh:'ค่าขนส่งและจัดส่ง',nameEn:'Transport and delivery',keywords:'delivery'}]});assert.equal(state.items[0].orderDiscountEligible,true);assert.equal(state.items[0].shippingEligible,true);assert.equal(state.shippingAllocation.categoryByBusiness.shop,'shop_shipping');assert.equal(c.needsZeroBasisShipping_(state),false);});
test('an unknown coupon with a discount covers all products and user edits are preserved',()=>{const c=subject();const state=c.createReceiptDetailState({receiptSummary:{paymentTotalSatang:10000,orderDiscountSatang:1000,shippingFeeSatang:500,shippingDiscountSatang:0,couponScope:'unknown'},shippingAllocation:{version:1,categoryByBusiness:{shop:'ship_b'},zeroBasisBusinessId:''},items:[{name:'A',finalAmountSatang:10000,businessId:'shop',categoryId:'stock',orderDiscountEligible:false,shippingEligible:false}]},'shop');c.applyReceiptConfirmationDefaults_(state,{selectedBusinessId:'shop',selectedCategoryId:'stock',type:'expense',categories:[{id:'ship_a',businessId:'shop',type:'expense',active:true,nameTh:'ค่าขนส่ง',nameEn:'Shipping',keywords:''},{id:'ship_b',businessId:'shop',type:'expense',active:true,nameTh:'จัดส่ง',nameEn:'Delivery',keywords:''}]});assert.equal(state.receiptSummary.couponScope,'all_products');assert.equal(state.items[0].orderDiscountEligible,true);assert.equal(state.items[0].shippingEligible,false);assert.equal(state.shippingAllocation.categoryByBusiness.shop,'ship_b');});
test('zero-basis ledger is requested only for positive net shipping with a zero post-discount basis',()=>{const c=subject();const base={shippingAllocation:{version:1,categoryByBusiness:{},zeroBasisBusinessId:''},items:[{finalAmountSatang:10000,orderDiscountEligible:true,shippingEligible:true}],receiptSummary:{orderDiscountSatang:10000,shippingFeeSatang:500,shippingDiscountSatang:0}};assert.equal(c.needsZeroBasisShipping_(base),true);assert.equal(c.needsZeroBasisShipping_({...base,receiptSummary:{...base.receiptSummary,orderDiscountSatang:9000}}),false);assert.equal(c.needsZeroBasisShipping_({...base,receiptSummary:{...base.receiptSummary,shippingDiscountSatang:500}}),false);});
test('save validation separates matched amounts from unresolved confirmation fields',()=>{const c=subject();const state={shippingAllocation:{version:1,categoryByBusiness:{},zeroBasisBusinessId:''},items:[{name:'Shop',quantity:1,businessId:'shop',categoryId:'stock',finalAmountSatang:10000,orderDiscountEligible:true,shippingEligible:true}],receiptSummary:{paymentTotalSatang:500,orderDiscountSatang:10000,shippingFeeSatang:500,shippingDiscountSatang:0,receiptTaxSatang:0,roundingSatang:0,receiptTaxMode:'none',paymentStatus:'unknown',couponScope:'unknown'}};const errors=c.validateReceiptDetailState(state).errors;assert.equal(errors['receiptSummary.paymentStatus'],undefined);assert.ok(errors['receiptSummary.couponScope']);assert.equal(errors['shippingAllocation.categoryByBusiness.shop'],undefined);assert.ok(errors['shippingAllocation.zeroBasisBusinessId']);});

test('receipt state treats every saved receipt as paid and never leaves tax for the user to choose',()=>{const c=subject();const state=c.createReceiptDetailState({receiptSummary:{paymentTotalSatang:10700,receiptTaxSatang:700,receiptTaxMode:'unknown',receiptTaxScope:'unknown',paymentStatus:'unknown'},items:[{name:'A',finalAmountSatang:10700,taxSatang:700,taxMode:'unknown'}]},'shop');assert.equal(state.receiptSummary.paymentStatus,'confirmed');assert.equal(state.receiptSummary.receiptTaxMode,'inclusive');assert.equal(state.receiptSummary.receiptTaxScope,'products_only');assert.equal(state.items[0].taxMode,'inclusive');assert.equal(c.calculateReceiptDetailState(state).reconciliationStatus,'matched');});
test('receipt state without a printed tax keeps tax empty',()=>{const c=subject();const state=c.createReceiptDetailState({receiptSummary:{paymentTotalSatang:500,receiptTaxSatang:null,receiptTaxMode:'unknown'},items:[{name:'A',finalAmountSatang:500}]},'shop');assert.equal(state.receiptSummary.receiptTaxSatang,0);assert.equal(state.receiptSummary.receiptTaxMode,'none');assert.equal(state.items[0].taxMode,'none');});
