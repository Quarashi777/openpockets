function validateImageFileMeta(file: { type: string; size: number } | null | undefined){return file&&['image/jpeg','image/png'].indexOf(file.type)>=0&&file.size<=10*1024*1024?null:t('server.invalidImage');}
function fitImageDimensions(width: number,height: number,maxSide: number){const scale=Math.min(1,maxSide/Math.max(width,height));return{width:Math.round(width*scale),height:Math.round(height*scale)};}
var receiptImageState: ReceiptImageState | null=null;
// The load of a saved receipt opened in the form (loadSavedReceipt_ in app.ts): photos and the save wait while it is loading or after it failed.
var savedReceiptLoad: ''|'loading'|'failed'='';var savedReceiptLoading: Promise<void>|null=null;var savedReceiptItem: ClientTransaction|null=null;
var RECEIPT_MAX_IMAGES=3;
// Images of the receipt in attach order. Saved ones carry fileId and url; new ones base64. The first image is mirrored
// on the state itself (base64, mimeType, previewUrl), the shape a one-image receipt always had.
function receiptImages_(state: ReceiptImageState | null){if(!state)return[];if(Array.isArray(state.images))return state.images;return state.base64||state.previewUrl?[{base64:state.base64,mimeType:state.mimeType,previewUrl:state.previewUrl}]:[];}
function receiptStateWithImages_(state: ReceiptImageState,images: ReceiptImageEntry[]){const first=images[0]||{};return Object.assign({},state,{images:images,base64:first.base64,mimeType:first.mimeType,previewUrl:first.previewUrl});}
function receiptNewImages_(state: ReceiptImageState | null){return receiptImages_(state).filter(function(image){return Boolean(image.base64);}).map(function(image){return{base64:image.base64,mimeType:image.mimeType};});}
// One image keeps the original request shape; two or three go as an ordered list.
function receiptImagePayload_(payload: TransactionPayload | AnalyzeReceiptPayload | TransactionPatch,images: ReceiptImage[]){if(images.length>1)payload.images=images;else (payload as TransactionPayload).image=images[0];return payload;}
var receiptSelectionVersion=0;
var receiptEditVersion=0;
function receiptBlank_(value: unknown){return value===null||value===undefined||value==='';}
function receiptIntegerOr_(value: unknown,fallback: SatangInput): SatangInput{if(receiptBlank_(value))return fallback;const number=Number(value);return Number.isSafeInteger(number)?number:value as SatangInput;}
function normalizeReceiptItem_(item: Partial<ReceiptDetailItem>,defaultBusinessId?: string): ReceiptDetailItem{const normalized=Object.assign({},item);normalized.quantity=receiptBlank_(item.quantity)?1:Number(item.quantity);normalized.discountSatang=receiptIntegerOr_(item.discountSatang,0);normalized.taxSatang=receiptIntegerOr_(item.taxSatang,0);normalized.businessId=item.businessId||defaultBusinessId||'';normalized.taxMode=['none','inclusive','exclusive'].indexOf(item.taxMode as string)>=0?item.taxMode:(normalized.taxSatang===0?'none':'inclusive');normalized.unitPriceSatang=receiptIntegerOr_(item.unitPriceSatang,null);normalized.finalAmountSatang=receiptIntegerOr_(item.finalAmountSatang,null);normalized.baseAmountSatang=receiptIntegerOr_(item.baseAmountSatang,Number.isSafeInteger(normalized.unitPriceSatang)?(normalized.unitPriceSatang as number)*(normalized.quantity as number):null);return normalized as ReceiptDetailItem;}
function receiptDefaultCouponScope_(scope: unknown,discount: unknown){if(scope==='all_products'||scope==='selected_products')return scope;return Math.abs(Number(discount))>0?'all_products':'none';}
function receiptFallbackCategoryId_(categories: Partial<CategoryRow>[],businessId: string,type: string){const active=categories.filter(function(category){return category.businessId===businessId&&category.type===type&&category.active!==false;});const other=active.find(function(category){return /_other$/.test(category.id!);})||active[0];return other?other.id!:'';}
function createReceiptDetailState(result: { receiptSummary?: ReceiptSummary; items?: Partial<ReceiptDetailItem>[]; shippingAllocation?: Partial<ReceiptDetailState["shippingAllocation"]> },defaultBusinessId?: string): ReceiptDetailState{if(!defaultBusinessId&&typeof formValue==='function')defaultBusinessId=formValue('form-business');const summary=Object.assign({},result.receiptSummary||{});summary.orderDiscountSatang=receiptIntegerOr_(summary.orderDiscountSatang,receiptIntegerOr_(summary.receiptDiscountSatang,0));summary.receiptDiscountSatang=summary.orderDiscountSatang;summary.shippingFeeSatang=receiptIntegerOr_(summary.shippingFeeSatang,0);summary.shippingDiscountSatang=receiptIntegerOr_(summary.shippingDiscountSatang,0);summary.receiptTaxSatang=receiptIntegerOr_(summary.receiptTaxSatang,0);summary.roundingSatang=receiptIntegerOr_(summary.roundingSatang,0);summary.couponScope=receiptDefaultCouponScope_(summary.couponScope,summary.orderDiscountSatang);summary.paymentStatus='confirmed';summary.receiptTaxScope=['products_only','all_charges'].indexOf(summary.receiptTaxScope!)>=0?summary.receiptTaxScope:'products_only';if((['none','inclusive','exclusive'] as unknown[]).indexOf(summary.receiptTaxMode)<0)summary.receiptTaxMode=summary.receiptTaxSatang===0?'none':'inclusive';const productItems=(result.items||[]).filter(function(item){return item.lineKind!=='shipping';});return{receiptSummary:summary as ReceiptDetailState["receiptSummary"],shippingAllocation:(result.shippingAllocation||{version:1,categoryByBusiness:{},zeroBasisBusinessId:''}) as ReceiptDetailState['shippingAllocation'],items:productItems.map(function(item,index){const explicitCoupon=typeof item.orderDiscountEligible==='boolean';let couponEligible=explicitCoupon?item.orderDiscountEligible:false;if(summary.couponScope==='all_products'||(summary.couponScope==='selected_products'&&productItems.length===1))couponEligible=true;if(summary.couponScope==='none')couponEligible=false;return Object.assign(normalizeReceiptItem_(item,defaultBusinessId),{lineNo:index+1,orderDiscountEligible:couponEligible,shippingEligible:item.shippingEligible!==false});}),confirmMismatch:false};}

function shippingCategoryCandidates_(categories: Partial<CategoryRow>[] | null | undefined,businessId: string,type: string){return(categories||[]).filter(function(category){return category.businessId===businessId&&category.type===type&&category.active!==false&&/ค่าขนส่ง|ค่าส่ง|ขนส่ง|จัดส่ง|shipping|delivery/i.test((category.nameTh||'')+' '+(category.nameEn||'')+' '+(category.keywords||''));});}
function applyReceiptConfirmationDefaults_(state: ReceiptDetailState,options: ReceiptConfirmationOptions){options=options||{};const categories=options.categories||[];(state.items||[]).forEach(function(item){if(options.enforceSelectedBusiness&&options.selectedBusinessId)item.businessId=options.selectedBusinessId;else if(!item.businessId)item.businessId=options.selectedBusinessId||'';const valid=categories.some(function(category){return category.id===item.categoryId&&category.businessId===item.businessId&&category.type===options.type&&category.active!==false;});if(!valid){const selected=categories.find(function(category){return category.id===options.selectedCategoryId&&category.businessId===item.businessId&&category.type===options.type&&category.active!==false;});item.categoryId=selected?selected.id!:receiptFallbackCategoryId_(categories,item.businessId,options.type!);}if(state.receiptSummary.couponScope==='all_products')item.orderDiscountEligible=true;if(state.receiptSummary.couponScope==='none')item.orderDiscountEligible=false;});const itemBusinesses=Array.from(new Set((state.items||[]).map(function(item){return item.businessId;}).filter(Boolean)));if(needsZeroBasisShipping_(state)&&(state.zeroBasisAuto||!categories.some(function(category){return category.businessId===state.shippingAllocation.zeroBasisBusinessId;}))){state.shippingAllocation.zeroBasisBusinessId=itemBusinesses.length===1?itemBusinesses[0]:(options.selectedBusinessId||itemBusinesses[0]||'');state.zeroBasisAuto=true;}const businesses=receiptShippingBusinesses_(state);const current=state.shippingAllocation.categoryByBusiness||{};const summary=state.receiptSummary||{};const positiveShipping=Number(summary.shippingFeeSatang||0)-Math.abs(Number(summary.shippingDiscountSatang||0))>0;const pendingZeroBasis=needsZeroBasisShipping_(state)&&!state.shippingAllocation.zeroBasisBusinessId;const unresolvedShipping=positiveShipping&&receiptShippingWeights_(state)===null;const retained=pendingZeroBasis||unresolvedShipping?itemBusinesses:businesses;state.shippingAllocation.categoryByBusiness={};retained.forEach(function(businessId){const valid=categories.some(function(category){return category.id===current[businessId]&&category.businessId===businessId&&category.type===options.type&&category.active!==false;});if(valid)state.shippingAllocation.categoryByBusiness[businessId]=current[businessId];else if(businesses.indexOf(businessId)>=0){const matches=shippingCategoryCandidates_(categories,businessId,options.type!);const fallback=matches.length===1?matches[0].id:receiptFallbackCategoryId_(categories,businessId,options.type!);if(fallback)state.shippingAllocation.categoryByBusiness[businessId]=fallback;}});if(!needsZeroBasisShipping_(state))state.shippingAllocation.zeroBasisBusinessId='';return state;}
// Editing a saved receipt: the form's business is the receipt's only when every line belongs to one business; a receipt split across businesses keeps its lines.
// A new receipt is re-analyzed for the new business instead (reanalyzeForSelectedBusiness_).
function moveReceiptToSelectedBusiness_(){const state=receiptImageState&&receiptImageState.existingReceiptId&&receiptImageState.detailState;const selected=formValue('form-business');if(!state||!selected)return;const businesses=Array.from(new Set(state.items.map(function(item){return item.businessId;})));if(businesses.length!==1||businesses[0]===selected)return;markReceiptEdited_();applyReceiptConfirmationDefaults_(state,{selectedBusinessId:selected,selectedCategoryId:formValue('form-category'),type:formValue('form-type'),categories:bootstrapData!.categories,enforceSelectedBusiness:true});renderReceiptDetails();}
function markReceiptEdited_(){receiptEditVersion+=1;}
function refreshReceiptDefaultsAndReconciliation_(){const state=receiptImageState&&receiptImageState.detailState;if(state)applyReceiptConfirmationDefaults_(state,{selectedBusinessId:formValue('form-business'),selectedCategoryId:formValue('form-category'),type:formValue('form-type'),categories:bootstrapData!.categories});renderReceiptReconciliation();}
function receiptShippingWeights_(state: ReceiptDetailState) {
  const summary = state.receiptSummary || {};
  const items = state.items || [];
  const targets = items.filter(function(item) {
    return summary.couponScope === 'all_products' || (summary.couponScope !== 'none' && item.orderDiscountEligible === true);
  });
  const total = targets.reduce(function(sum,item) { return sum + Number(item.finalAmountSatang || 0); },0);
  const discount = Math.abs(Number(summary.orderDiscountSatang || 0));
  if (!Number.isSafeInteger(discount) || discount > total) return null;
  const allocations = new Map<ReceiptDetailItem, number>(); let used = 0;
  const ranked = targets.map(function(item,index) {
    const raw = total ? discount * Number(item.finalAmountSatang || 0) / total : 0;
    const floor = Math.floor(raw); used += floor; allocations.set(item,floor);
    return {item:item,index:index,fraction:raw-floor};
  }).sort(function(a,b) { return b.fraction-a.fraction || a.index-b.index; });
  for (let index=0; index<discount-used; index+=1) allocations.set(ranked[index].item,allocations.get(ranked[index].item)!+1);
  const weights = new Map<string, number>();
  items.filter(function(item) { return item.shippingEligible !== false; }).forEach(function(item) {
    weights.set(item.businessId,(weights.get(item.businessId)||0)+Number(item.finalAmountSatang||0)-(allocations.get(item)||0));
  });
  return weights;
}
function needsZeroBasisShipping_(state: ReceiptDetailState) {
  const summary = state.receiptSummary || {};
  if (Number(summary.shippingFeeSatang||0)-Math.abs(Number(summary.shippingDiscountSatang||0)) <= 0) return false;
  const weights = receiptShippingWeights_(state);
  return weights !== null && Array.from(weights.values()).every(function(value) { return value === 0; });
}
function receiptShippingBusinesses_(state: ReceiptDetailState) {
  const summary = state.receiptSummary || {};
  if (Number(summary.shippingFeeSatang || 0) - Math.abs(Number(summary.shippingDiscountSatang || 0)) <= 0) return [];
  if (needsZeroBasisShipping_(state)) return [state.shippingAllocation.zeroBasisBusinessId].filter(Boolean);
  const weights = receiptShippingWeights_(state);
  return weights ? Array.from(weights.keys()).filter(function(id) { return id && weights.get(id)! > 0; }) : [];
}
function validateReceiptDetailState(state: ReceiptDetailState, options?: ReceiptConfirmationOptions) {
  const errors: FormErrors = {};
  if (!state.items || !state.items.length) errors.items = t('receipt.errorNoItems');
  (state.items || []).forEach(function(raw,index) {
    const item = normalizeReceiptItem_(raw,''); const prefix = 'items.' + index + '.';
    if (!String(item.name || '').trim()) errors[prefix+'name'] = t('receipt.errorItemName');
    if (!item.businessId) errors[prefix+'businessId'] = t('form.chooseBusiness');
    if (!item.categoryId) errors[prefix+'categoryId'] = t('form.errorCategory');
    if (!Number.isSafeInteger(item.finalAmountSatang) || (item.finalAmountSatang as number) < 0) errors[prefix+'finalAmountSatang'] = t('receipt.errorFinalAmount');
  });
  const summary = state.receiptSummary || {};
  if (['all_products','selected_products','none'].indexOf(summary.couponScope!) < 0) errors['receiptSummary.couponScope'] = t('receipt.errorCouponScope');
  const net = Number(summary.shippingFeeSatang || 0) - Math.abs(Number(summary.shippingDiscountSatang || 0));
  if (net > 0) {
    receiptShippingBusinesses_(state).forEach(function(businessId) {
      if (!state.shippingAllocation.categoryByBusiness[businessId]) {
        let message = t('receipt.errorShippingCategory');
        if (options && Array.isArray(options.categories)) {
          const matches = shippingCategoryCandidates_(options.categories,businessId,options.type!);
          if (matches.length === 0) message = t('receipt.errorNoShippingCategory');
          else if (matches.length > 1) message = t('receipt.errorManyShippingCategories');
        }
        errors['shippingAllocation.categoryByBusiness.'+businessId] = message;
      }
    });
    if (needsZeroBasisShipping_(state) && !state.shippingAllocation.zeroBasisBusinessId) errors['shippingAllocation.zeroBasisBusinessId'] = t('receipt.errorShippingBusiness');
  }
  return {valid:Object.keys(errors).length===0,errors:errors};
}
function receiptItemCategories_(categories: Partial<CategoryRow>[],businessId: string,type: string){return categories.filter(function(item){return item.businessId===businessId&&item.type===type;});}
function receiptStateFromSavedDetail(detail: TransactionDetail,defaultBusinessId: string) {
  if (!detail || !detail.receipt || !Array.isArray(detail.items)) return null;
  const receipt = detail.receipt;
  let allocation = {version:1,categoryByBusiness:{},zeroBasisBusinessId:''};
  try { if (receipt.shippingAllocationJson) allocation = JSON.parse(receipt.shippingAllocationJson); } catch (_error) {}
  const legacy = !receipt.shippingAllocationJson && !receipt.couponScope && !receipt.paymentStatus &&
    !Number(receipt.shippingFeeSatang) && !Number(receipt.shippingDiscountSatang);
  const state = createReceiptDetailState({receiptSummary:{
    paymentTotalSatang:Number(receipt.paymentTotalSatang),orderDiscountSatang:Number(receipt.receiptDiscountSatang),
    shippingFeeSatang:Number(receipt.shippingFeeSatang||0),shippingDiscountSatang:Number(receipt.shippingDiscountSatang||0),
    couponScope:receipt.couponScope||(Number(receipt.receiptDiscountSatang)?'all_products':'none'),
    paymentStatus:receipt.paymentStatus||'confirmed',receiptTaxSatang:Number(receipt.receiptTaxSatang),
    receiptTaxMode:receipt.receiptTaxMode,receiptTaxScope:receipt.receiptTaxScope||'products_only',
    // Cast: saved receipt item rows have no index signature; createReceiptDetailState normalizes each item.
    roundingSatang:Number(receipt.roundingSatang)},shippingAllocation:allocation,items:detail.items as unknown as Partial<ReceiptDetailItem>[]},defaultBusinessId);
  state.legacyContract = legacy;
  state.confirmMismatch = legacy && receipt.reconciliationStatus === 'mismatch';
  return state;
}
// Cast: a new line has no businessId until the user picks a ledger; validateReceiptDetailState requires it before saving.
function addReceiptItem(state: ReceiptDetailState,categoryId: string){state.items.push({lineNo:state.items.length+1,name:'',quantity:null,unitPriceSatang:null,baseAmountSatang:null,discountSatang:0,taxSatang:0,taxMode:'unknown',categoryId:categoryId||'',finalAmountSatang:null,source:'manual'} as unknown as ReceiptDetailItem);return state;}
function removeReceiptItem(state: ReceiptDetailState,index: number){state.items.splice(index,1);state.items.forEach(function(item,i){item.lineNo=i+1;});return state;}
function calculateReceiptDetailState(state: ReceiptDetailState){const normalized=createReceiptDetailState(state,'');const values=normalized.items.map(function(item){return Number.isSafeInteger(item.finalAmountSatang)?item.finalAmountSatang:null;});// Read after the integer checks below.
  const summary=(normalized.receiptSummary||{}) as ReceiptSummaryForCalculation;const amounts=['paymentTotalSatang','orderDiscountSatang','shippingFeeSatang','shippingDiscountSatang','receiptTaxSatang','roundingSatang'];if(values.some(function(value){return value===null;})||amounts.some(function(key){return!Number.isSafeInteger(summary[key]);})||summary.shippingDiscountSatang!>summary.shippingFeeSatang!||(['none','inclusive','exclusive'] as unknown[]).indexOf(summary.receiptTaxMode)<0)return{itemSubtotalSatang:null,calculatedTotalSatang:null,differenceSatang:null,reconciliationStatus:'incomplete'};const subtotal=values.reduce(function(sum,value){return (sum as number)+(value as number);},0) as number;const calculated=subtotal-Math.abs(summary.orderDiscountSatang)+summary.shippingFeeSatang!-Math.abs(summary.shippingDiscountSatang)+(summary.receiptTaxMode==='exclusive'?summary.receiptTaxSatang:0)!+summary.roundingSatang;const difference=summary.paymentTotalSatang!-calculated;return{itemSubtotalSatang:subtotal,netShippingSatang:summary.shippingFeeSatang!-Math.abs(summary.shippingDiscountSatang),calculatedTotalSatang:calculated,differenceSatang:difference,reconciliationStatus:difference===0?'matched':'mismatch'};}
function receiptInputToSatang(value: unknown){const match=/^([+-]?)(\d+)(?:\.(\d{1,2}))?$/.exec(String(value||'').trim().replace(/,/g,''));if(!match)return null;const amount=Number(match[2])*100+Number((match[3]||'').padEnd(2,'0'));return match[1]==='-'?-amount:amount;}
function receiptSatangToInput(value: unknown){return Number.isSafeInteger(value)?((value as number)/100).toFixed(receiptCurrency().decimals):'';}
// The app's currency (app.html) when loaded; the receipt helpers also run on their own with the default Thai Baht.
function receiptCurrency(){return typeof appCurrency==='function'?appCurrency():{symbol:'฿',decimals:2,unit:'บาท'};}
function receiptCurrencyUnit_(){return typeof appCurrencyUnit==='function'?appCurrencyUnit():receiptCurrency().unit;}
async function preprocessReceiptImage(file: File){const error=validateImageFileMeta(file);if(error)throw new Error(error);const bitmap=await createImageBitmap(file,{imageOrientation:'from-image'});const size=fitImageDimensions(bitmap.width,bitmap.height,1600);const canvas=document.createElement('canvas');canvas.width=size.width;canvas.height=size.height;canvas.getContext('2d')!.drawImage(bitmap,0,0,size.width,size.height);bitmap.close();const dataUrl=canvas.toDataURL('image/jpeg',0.8);return{base64:dataUrl.split(',')[1],mimeType:'image/jpeg',previewUrl:dataUrl};}
function receiptAnalysisFormValues(result: ReceiptAnalysis){return{type:result.type,date:result.date||'',amount:String(result.amount),categoryId:result.categoryId,vendor:result.vendor||''};}
function attachReceiptDetails(payload: TransactionPayload | TransactionPatch,state: ReceiptDetailState | null | undefined) {
  const summary = Object.assign({},state!.receiptSummary);
  if (state!.legacyContract && summary.shippingFeeSatang === 0 && summary.shippingDiscountSatang === 0) {
    delete summary.orderDiscountSatang; delete summary.shippingFeeSatang; delete summary.shippingDiscountSatang;
    delete summary.couponScope; delete summary.paymentStatus; delete summary.receiptTaxScope;
  } else payload.shippingAllocation = state!.shippingAllocation;
  payload.receiptSummary = summary;
  // Cast: the lines were checked by validateReceiptDetailState; amounts typed on screen are already numbers here.
  payload.items = state!.items.filter(function(item){return item.lineKind!=='shipping';}) as unknown as ReceiptLineItem[];
  payload.confirmMismatch = state!.confirmMismatch === true;
  return payload;
}
function attachReceiptPayload(payload: TransactionPayload | TransactionPatch,receipt: ReceiptImageState | null){if(!receipt)return payload;(payload as TransactionPayload).inputMethod='photo';receiptImagePayload_(payload,receiptNewImages_(receipt) as ReceiptImage[]);if(receipt.analysis){payload.aiConfidence=receipt.analysis.confidence;payload.aiModel=receipt.analysis.model||'';}if(receipt.detailState)attachReceiptDetails(payload,receipt.detailState);return payload;}
function clearReceiptImage(){receiptSelectionVersion+=1;receiptImageState=null;['receipt-file','receipt-camera-file'].forEach(function(id){const input=document.getElementById(id);if(input)(input as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value='';});renderReceiptPreview();renderReceiptDetails();}
function renderReceiptPreview(){const preview=document.getElementById('receipt-preview');const remove=document.getElementById('receipt-remove');const analyze=document.getElementById('receipt-analyze');const images=receiptImages_(receiptImageState);preview!.hidden=!receiptImageState||images.length!==1;remove!.hidden=!receiptImageState||!images.length;renderReceiptImageStrip_(images);const status=receiptImageState&&receiptImageState.analysisStatus;analyze!.hidden=!receiptImageState||status==='done'||!receiptNewImages_(receiptImageState).length||Boolean(receiptImageState.existingReceiptId);(analyze! as HTMLButtonElement | HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).disabled=status==='analyzing';analyze!.textContent=status==='analyzing'?t('receipt.analyzing'):t('receipt.analyze');document.getElementById('receipt-business-hint')!.hidden=analyze!.hidden||(analyze! as HTMLButtonElement | HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).disabled||(document.getElementById('form-business')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value!=='';if(images.length)receiptShowImage_(preview as HTMLImageElement,images[0]);else preview!.removeAttribute('src');if(typeof renderFormChoices==='function')renderFormChoices();}
// Two or three images show as a strip with a remove button on each; one image keeps the single preview above.
// The pickers stay until three images are attached; "n/3" shows how many there are.
// A saved image loads through the app's getReceiptImage loader; a picked image is already a data URL.
function receiptShowImage_(img: HTMLImageElement,image: ReceiptImageEntry){if(typeof setReceiptImageSrc_==='function')setReceiptImageSrc_(img,image);else if(image.previewUrl)img.src=image.previewUrl;}
function renderReceiptImageStrip_(images: ReceiptImageEntry[]){const strip=document.getElementById('receipt-previews');const count=document.getElementById('receipt-image-count');if(!strip||!count)return;const locked=Boolean(typeof editingTransaction!=='undefined'&&editingTransaction&&editingTransaction.installmentMonths>0);count.hidden=!images.length;count.textContent=images.length+'/'+RECEIPT_MAX_IMAGES;['receipt-select','receipt-capture'].forEach(function(id){const button=document.getElementById(id);if(button)button.hidden=locked||images.length>=RECEIPT_MAX_IMAGES;});strip.hidden=images.length<2;strip.textContent='';if(images.length<2)return;images.forEach(function(image,index){const item=document.createElement('div');item.className='receipt-thumb';const open=document.createElement('button');open.type='button';open.className='receipt-thumb-open';open.setAttribute('aria-label',t('receipt.viewPhoto',{n:index+1}));const img=document.createElement('img');img.alt=t('receipt.photoN',{n:index+1});receiptShowImage_(img,image);open.appendChild(img);open.addEventListener('click',function(){openReceiptViewer(images,index);});const remove=document.createElement('button');remove.type='button';remove.className='receipt-thumb-remove';remove.textContent='×';remove.setAttribute('aria-label',t('receipt.removePhotoN',{n:index+1}));remove.addEventListener('click',function(){removeReceiptImageAt(index);});item.append(open,remove);strip.appendChild(item);});}
// ลบรูป: a saved receipt with lines keeps its lines and drops only its images; anything else is cleared as before.
function removeAllReceiptImages(){const state=receiptImageState;if(state&&state.existingReceiptId&&state.detailState){receiptSelectionVersion+=1;receiptImagesChanged_([]);return;}clearReceiptImage();}
function removeReceiptImageAt(index: number){const state=receiptImageState;if(!state)return;const images=receiptImages_(state).slice();images.splice(index,1);if(!images.length){removeAllReceiptImages();return;}receiptSelectionVersion+=1;receiptImagesChanged_(images);}
// A change of images re-runs the analysis unless the user already edited its result; saved receipts are never re-analyzed.
function receiptImagesChanged_(images: ReceiptImageEntry[]){const state=receiptImageState;const edited=Boolean(state!.detailState&&state!.detailEditVersion!==receiptEditVersion)||(state!.formAtAnalysis!==undefined&&state!.formAtAnalysis!==receiptTypedFields_());const rerun=!state!.existingReceiptId&&!edited;receiptImageState=receiptStateWithImages_(state!,images);receiptImageState.imagesChanged=true;if(rerun)Object.assign(receiptImageState,{analysisStatus:'',analysis:null,detailState:null,dateFromReceipt:''});renderReceiptPreview();renderReceiptDetails();if(rerun&&formValue('form-business'))analyzeSelectedReceipt();}
function receiptField_(container: HTMLElement, key: string, text: string, value: unknown, options: (string | undefined)[][] | null, onChange: (value: string) => void) {
  const label = document.createElement('label');
  label.textContent = text;
  // A select for a choice, else an input: callers set what only one of them has (type).
  const control = document.createElement(options ? 'select' : 'input') as HTMLInputElement & HTMLSelectElement;
  control.dataset.receiptField = key;
  if (options) options.forEach(function(option) {
    const element = document.createElement('option');
    element.value = option[0]!; element.textContent = option[1]!; control.appendChild(element);
  });
  else control.inputMode = 'decimal';
  control.value = (value == null ? '' : value) as string;
  control.addEventListener(options ? 'change' : 'input', function() { onChange(control.value); });
  label.appendChild(control); container.appendChild(label);
  return control;
}
function renderReceiptDetails() {
  const section = document.getElementById('receipt-details');
  if (!section) return;
  const state = receiptImageState && receiptImageState.detailState;
  section.hidden = !state;
  if (!state) return;
  applyReceiptConfirmationDefaults_(state, { selectedBusinessId: formValue('form-business'),
    selectedCategoryId: formValue('form-category'), type: formValue('form-type'), categories: bootstrapData!.categories });
  const summary = document.getElementById('receipt-summary-fields');
  const advanced = document.getElementById('receipt-advanced-fields') || summary;
  summary!.textContent = ''; if (advanced !== summary) advanced!.textContent = '';
  [['paymentTotalSatang',t('receipt.paymentTotal')],['orderDiscountSatang',t('receipt.orderDiscount')],
    ['shippingFeeSatang',t('receipt.shippingFee')],['shippingDiscountSatang',t('receipt.shippingDiscount')],
    ['roundingSatang',t('receipt.rounding')]].forEach(function(field) {
    const target = field[0] === 'roundingSatang' ? advanced : summary;
    receiptField_(target!, 'receiptSummary.' + field[0], field[1], receiptSatangToInput(state.receiptSummary[field[0]]), null, function(value) {
      markReceiptEdited_(); state.receiptSummary[field[0]] = receiptInputToSatang(value);
      if (field[0] === 'orderDiscountSatang') {
        state.receiptSummary.receiptDiscountSatang = state.receiptSummary.orderDiscountSatang;
        // The server rejects a discount with scope "none", so this combination can never be saved.
        if (state.receiptSummary.couponScope === 'none' && Math.abs(Number(state.receiptSummary.orderDiscountSatang)) > 0) {
          state.receiptSummary.couponScope = 'all_products';
          state.items.forEach(function(item) { item.orderDiscountEligible = true; });
          (document.getElementById('receipt-couponScope')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value = 'all_products';
        }
      }
      refreshReceiptDefaultsAndReconciliation_();
    });
  });
  const netLabel = document.createElement('label');
  netLabel.textContent = t('receipt.shippingNet');
  const net = document.createElement('output'); net.id = 'receipt-net-shipping';
  netLabel.appendChild(net); summary!.appendChild(netLabel);
  // Tax is display-only: shown when the receipt printed a tax amount, never entered or estimated.
  if ((state.receiptSummary.receiptTaxSatang as number) > 0) {
    const taxLabel = document.createElement('label'); taxLabel.textContent = t('receipt.tax');
    const tax = document.createElement('output'); tax.id = 'receipt-tax-display';
    tax.textContent = receiptSatangToInput(state.receiptSummary.receiptTaxSatang) + ' ' + receiptCurrencyUnit_();
    taxLabel.appendChild(tax); summary!.appendChild(taxLabel);
  }
  ([['couponScope',t('receipt.couponScope'),[['all_products',t('receipt.couponAll')],['selected_products',t('receipt.couponSelected')],['none',t('receipt.couponNone')],['unknown',t('receipt.couponUnknown')]]]] as [string, string, string[][]][]).forEach(function(field) {
    const control = receiptField_(summary!, 'receiptSummary.' + field[0], field[1], state.receiptSummary[field[0]], field[2], function(value) {
      markReceiptEdited_(); state.receiptSummary[field[0]] = value;
      if (field[0] === 'couponScope') state.legacyContract = false;
      if (field[0] === 'couponScope') {
        if (value === 'all_products' || value === 'none') state.items.forEach(function(item) { item.orderDiscountEligible = value === 'all_products'; });
        renderReceiptDetails();
      } else refreshReceiptDefaultsAndReconciliation_();
    });
    control.id = 'receipt-' + field[0];
  });
  const container = document.getElementById('receipt-items'); container!.textContent = '';
  state.items.forEach(function(item,index) {
    const card = document.createElement('div'); card.className = 'receipt-item';
    [['name',t('receipt.itemName'),'text'],['quantity',t('receipt.quantity'),'number'],['unitPriceSatang',t('receipt.unitPrice'),'money'],
      ['discountSatang',t('receipt.itemDiscount'),'money'],['finalAmountSatang',t('receipt.itemTotal'),'money']].forEach(function(field) {
      const value = field[2] === 'money' ? receiptSatangToInput(item[field[0]]) : item[field[0]];
      const input = receiptField_(card, field[0], field[1], value, null, function(value) {
        markReceiptEdited_(); item[field[0]] = field[2] === 'money' ? receiptInputToSatang(value) :
          (field[2] === 'number' ? (value === '' ? null : Number(value)) : value);
        refreshReceiptDefaultsAndReconciliation_();
      });
      (input as HTMLInputElement).type = field[2] === 'text' ? 'text' : 'number';
      input.inputMode = field[2] === 'text' ? 'text' : 'decimal';
    });
    const business = receiptField_(card, 'businessId', t('common.business'), item.businessId,
      bootstrapData!.businesses.map(function(value) { return [value.id,localName(value.nameTh,value.nameEn)]; }), function(value) {
        markReceiptEdited_(); item.businessId = value;
        renderReceiptDetails();
      });
    business.className = 'receipt-business-select';
    receiptField_(card, 'categoryId', t('common.category'), item.categoryId,
      receiptItemCategories_(bootstrapData!.categories,item.businessId,formValue('form-type')).map(function(value) { return [value.id,localName(value.nameTh,value.nameEn)]; }),
      function(value) { markReceiptEdited_(); item.categoryId = value; });
    const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'danger-button'; remove.textContent = t('receipt.removeItem');
    remove.addEventListener('click', function() { markReceiptEdited_(); removeReceiptItem(state,index); renderReceiptDetails(); }); card.appendChild(remove);
    const details = document.createElement('details'); details.className = 'receipt-item-options'; details.open = item.optionsOpen === true;
    details.addEventListener('toggle', function() { if (details.isConnected) item.optionsOpen = details.open; });
    const heading = document.createElement('summary'); heading.textContent = t('receipt.allocationDetails'); details.appendChild(heading);
    [['orderDiscountEligible',t('receipt.inOrderDiscount')],['shippingEligible',t('receipt.inShipping')]].forEach(function(field) {
      const label = document.createElement('label'); const input = document.createElement('input');
      input.type = 'checkbox'; input.dataset.receiptField = field[0]; input.checked = item[field[0]] === true;
      input.addEventListener('change', function() {
        markReceiptEdited_(); item[field[0]] = input.checked;
        if (field[0] === 'orderDiscountEligible') {
          state.receiptSummary.couponScope = 'selected_products'; state.legacyContract = false;
          (document.getElementById('receipt-couponScope')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value = 'selected_products';
        }
        refreshReceiptDefaultsAndReconciliation_();
      });
      label.appendChild(input); label.appendChild(document.createTextNode(' ' + field[1])); details.appendChild(label);
    });
    card.appendChild(details); container!.appendChild(card);
  });
  renderReceiptReconciliation();
}
function renderReceiptShippingAllocation_(state: ReceiptDetailState) {
  const allocation = document.getElementById('receipt-shipping-allocation');
  if (!allocation) return;
  allocation.textContent = '';
  const zeroBasis = needsZeroBasisShipping_(state);
  const businesses = receiptShippingBusinesses_(state);
  businesses.forEach(function(businessId) {
    const found = bootstrapData!.businesses.find(function(item) { return item.id === businessId; });
    const name = found ? localName(found.nameTh, found.nameEn) || businessId : businessId;
    const options = ([['',t('receipt.chooseOption')]] as (string | undefined)[][]).concat(receiptItemCategories_(bootstrapData!.categories,businessId,formValue('form-type')).map(function(category) { return [category.id,localName(category.nameTh,category.nameEn)]; }));
    const select = receiptField_(allocation, 'shippingAllocation.categoryByBusiness.' + businessId, t('receipt.shippingCategoryFor', { name: name }),
      state.shippingAllocation.categoryByBusiness[businessId] || '', options, function(value) { markReceiptEdited_(); state.shippingAllocation.categoryByBusiness[businessId] = value; });
    select.dataset.shippingBusinessId = businessId;
  });
  if (zeroBasis) {
    const select = receiptField_(allocation, 'shippingAllocation.zeroBasisBusinessId', t('receipt.zeroBasisBusiness'),
      state.shippingAllocation.zeroBasisBusinessId || '', [['',t('receipt.chooseOption')]].concat(bootstrapData!.businesses.map(function(business) { return [business.id,localName(business.nameTh,business.nameEn)]; })),
      function(value) { markReceiptEdited_(); state.zeroBasisAuto = false; state.shippingAllocation.zeroBasisBusinessId = value; refreshReceiptDefaultsAndReconciliation_(); });
    select.id = 'receipt-zero-basis-business'; select.parentElement!.className = 'receipt-zero-basis';
  }
}
function renderReceiptFieldErrors(errors: FormErrors) {
  document.querySelectorAll('.receipt-field-error').forEach(function(node) { node.remove(); });
  document.querySelectorAll('#receipt-details [aria-invalid]').forEach(function(node) { node.removeAttribute('aria-invalid'); });
  Object.keys(errors || {}).forEach(function(key) {
    const match = /^items\.(\d+)\.(.+)$/.exec(key);
    const container = match ? document.querySelectorAll('.receipt-item')[Number(match[1])] : document.getElementById('receipt-details');
    const field = match ? match[2] : key;
    const control = container && Array.from(container.querySelectorAll('[data-receipt-field]')).find(function(node) { return (node as HTMLElement).dataset.receiptField === field; });
    if (!control) return;
    control.setAttribute('aria-invalid','true');
    const details = control.closest('details'); if (details) details.open = true;
    const note = document.createElement('small'); note.className = 'receipt-field-error'; note.textContent = errors[key]; control.parentElement!.appendChild(note);
  });
}
// The AI's own check of a 2-3 image receipt: a warning only, saving stays possible after the user checks the lines.
function renderReceiptOverlapWarning_(){const box=document.getElementById('receipt-overlap-warning');if(!box)return;const analysis=receiptImageState&&receiptImageState.analysis;const check=analysis&&analysis.overlapCheck;const names=check?(check.suspectedLineNos||[]).map(function(lineNo: number){const item=(analysis.items||[])[lineNo-1];return item&&item.name?item.name:'#'+lineNo;}):[];const lines=[];/* The AI's own overlap verdict is only a hint: when the app's own check of the items against the payment total matches, there is nothing to warn about (several stores have no one printed total to compare with). */const detail=receiptImageState&&receiptImageState.detailState;const ownMatch=Boolean(detail)&&calculateReceiptDetailState(detail!).reconciliationStatus==='matched';if(analysis&&analysis.partialStores)lines.push(t('receipt.partialStores'));if(check&&check.status==='mismatch'&&!ownMatch)lines.push(t('receipt.multiMismatch'));if(names.length)lines.push(t('receipt.possibleDuplicates',{names:names.join(', ')}));box.hidden=!lines.length;box.textContent=lines.join(' ');}
function renderReceiptReconciliation(){renderReceiptOverlapWarning_();const state=receiptImageState&&receiptImageState.detailState;if(!state)return;renderReceiptShippingAllocation_(state);const output=document.getElementById('receipt-net-shipping');if(output){const fee=state.receiptSummary.shippingFeeSatang;const discount=state.receiptSummary.shippingDiscountSatang;output.textContent=Number.isSafeInteger(fee)&&Number.isSafeInteger(discount)&&discount!<=fee!?receiptSatangToInput((fee as number)-(discount as number))+' '+receiptCurrencyUnit_():t('receipt.check');}const result=calculateReceiptDetailState(state);const box=document.getElementById('receipt-reconciliation');const confirm=document.getElementById('receipt-confirm-mismatch');if(result.reconciliationStatus==='incomplete'){box!.textContent=t('receipt.incomplete');box!.className='receipt-reconciliation mismatch';confirm!.hidden=true;state.confirmMismatch=false;}else if(result.reconciliationStatus==='mismatch'){box!.textContent=t('receipt.mismatch',{amount:receiptSatangToInput(result.differenceSatang)+' '+receiptCurrencyUnit_()});box!.className='receipt-reconciliation mismatch';confirm!.hidden=false;}else{box!.textContent=t('receipt.matched');box!.className='receipt-reconciliation matched';confirm!.hidden=true;state.confirmMismatch=false;}}
function receiptTypedFields_(){return['form-type','form-date','form-amount','form-vendor'].map(function(id){return formValue(id);}).join('|');}
// The account is now chosen after the photo, and the analysis result is tied to the account it ran for: run it again unless the user already typed over it.
function reanalyzeForSelectedBusiness_(){const image=receiptImageState;if(!image||image.existingReceiptId||!receiptNewImages_(image).length||!formValue('form-business'))return;const edited=(image.detailState&&image.detailEditVersion!==receiptEditVersion)||(image.formAtAnalysis!==undefined&&image.formAtAnalysis!==receiptTypedFields_());if(edited||image.formAtAnalysis===undefined)return;refreshFormCategories();receiptImageState=Object.assign({},image,{analysisStatus:'',analysis:null,detailState:null,dateFromReceipt:''});renderReceiptDetails();analyzeSelectedReceipt();}
async function analyzeSelectedReceipt(){if(!receiptImageState||receiptImageState.analysisStatus==='analyzing'||receiptImageState.analysisStatus==='done')return;const analyzedImage=receiptImageState;const trackedFields=['form-business','form-type','form-date','form-amount','form-category','form-vendor'];const formAtRequest=trackedFields.map(function(id){return formValue(id);});const selectedBusinessId=formAtRequest[0];const editVersionAtRequest=receiptEditVersion;const editedBeforeRequest=Boolean(receiptImageState.detailState)&&receiptImageState.detailEditVersion!==receiptEditVersion;const box=document.getElementById('form-errors');analyzedImage.analysisStatus='analyzing';analyzedImage.formAtAnalysis=receiptTypedFields_();renderReceiptPreview();try{const images=receiptNewImages_(analyzedImage);const result=await apiRequest('analyzeReceipt',[images.length>1?{images:images as ReceiptImage[],businessId:selectedBusinessId}:{base64:images[0].base64!,mimeType:images[0].mimeType!,businessId:selectedBusinessId}]);if(receiptImageState!==analyzedImage)return;if(trackedFields.some(function(id,index){return formValue(id)!==formAtRequest[index];})||editedBeforeRequest||receiptEditVersion!==editVersionAtRequest){analyzedImage.analysisStatus='failed';box!.hidden=false;box!.textContent=t('receipt.editedDuringAnalysis');return;}if(!result.ok){analyzedImage.analysisStatus='failed';box!.hidden=false;box!.textContent=result.error.message;return;}analyzedImage.analysisStatus='done';receiptImageState.analysis=result.data;if(result.data.items)receiptImageState.detailState=createReceiptDetailState(result.data as Parameters<typeof createReceiptDetailState>[0],selectedBusinessId);const values=receiptAnalysisFormValues(result.data);(document.getElementById('form-type')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value=values.type;analyzedImage.dateFromReceipt=values.date;(document.getElementById('form-date')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value=values.date||formValue('form-date')||todayInAppTimezone();(document.getElementById('form-amount')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value=values.amount;(document.getElementById('form-vendor')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value=values.vendor;refreshFormCategories();if(typeof refreshInstallmentFields==='function')refreshInstallmentFields();(document.getElementById('form-category')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value=values.categoryId;if(receiptImageState.detailState)applyReceiptConfirmationDefaults_(receiptImageState.detailState,{selectedBusinessId:selectedBusinessId,selectedCategoryId:values.categoryId,type:values.type,categories:bootstrapData!.categories,enforceSelectedBusiness:true});receiptImageState.detailEditVersion=receiptEditVersion;analyzedImage.formAtAnalysis=receiptTypedFields_();renderReceiptDetails();box!.hidden=true;}catch(error){if(receiptImageState!==analyzedImage)return;analyzedImage.analysisStatus='failed';box!.hidden=false;box!.textContent=t('server.analyzeFailed');}finally{if(analyzedImage.analysisStatus==='analyzing')analyzedImage.analysisStatus='failed';renderReceiptPreview();/* Re-check the bars: the analysis may have re-rendered or moved focus (#111). */if(typeof syncFormFieldFocus_==='function')syncFormFieldFocus_();}}
// Added images go after the ones already attached (up to three in all), keeping the order they were picked in.
async function selectReceiptImage(input: { files: ArrayLike<File> | null; value?: string }){if(!input.files![0])return;/* A photo picked while the saved receipt loads is added once it has loaded, and dropped if it fails to load. */if(savedReceiptLoad==='failed')return;if(savedReceiptLoad==='loading'){const generation=formGeneration;await savedReceiptLoading;if(generation!==formGeneration||savedReceiptLoad)return;}const box=document.getElementById('form-errors');const current=receiptImages_(receiptImageState);const room=RECEIPT_MAX_IMAGES-current.length;if(room<=0)return;const picked=Array.prototype.slice.call(input.files);const files=picked.slice(0,room);const version=++receiptSelectionVersion;/* A saved receipt whose images were all removed keeps its lines: new photos are added to it, not started afresh. */const fresh=!current.length&&!(receiptImageState&&receiptImageState.existingReceiptId);const previous=receiptImageState;if(fresh){receiptImageState=null;const advanced=document.getElementById('receipt-advanced');if(advanced)(advanced as HTMLDialogElement).open=false;renderReceiptPreview();renderReceiptDetails();}try{const converted=[];for(const file of files)converted.push(await preprocessReceiptImage(file));if(version!==receiptSelectionVersion)return;if(picked.length>room){box!.hidden=false;box!.textContent=t('receipt.tooMany',{max:RECEIPT_MAX_IMAGES,used:files.length});}if(fresh&&converted.length===1){receiptImageState=converted[0];renderReceiptPreview();renderReceiptDetails();if(formValue('form-business'))analyzeSelectedReceipt();return;}if(fresh){receiptImageState=receiptStateWithImages_({},converted);renderReceiptPreview();renderReceiptDetails();if(formValue('form-business'))analyzeSelectedReceipt();return;}if(receiptImageState!==previous)return;receiptImagesChanged_(current.concat(converted));}catch(error){if(version!==receiptSelectionVersion)return;box!.hidden=false;box!.textContent=(error as Error).message;}}
function initializeReceiptUi(){const picker=document.getElementById('receipt-file');const camera=document.getElementById('receipt-camera-file');document.getElementById('receipt-select')!.addEventListener('click',function(){(picker! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value='';picker!.click();});document.getElementById('receipt-capture')!.addEventListener('click',function(){(camera! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value='';camera!.click();});[picker,camera].forEach(function(input){input!.addEventListener('change',function(){return selectReceiptImage(input as HTMLInputElement);});});document.getElementById('receipt-analyze')!.addEventListener('click',analyzeSelectedReceipt);document.getElementById('receipt-remove')!.addEventListener('click',removeAllReceiptImages);const retry=document.getElementById('receipt-load-retry');if(retry)retry.addEventListener('click',function(){if(savedReceiptItem&&savedReceiptLoad==='failed')loadSavedReceipt_(savedReceiptItem,formGeneration);});const preview=document.getElementById('receipt-preview');if(preview&&preview.addEventListener)preview.addEventListener('click',function(){const images=receiptImages_(receiptImageState);if(images.length&&typeof openReceiptViewer==='function')openReceiptViewer(images,0);});document.getElementById('form-business')!.addEventListener('change',renderReceiptPreview);document.getElementById('form-business')!.addEventListener('change',reanalyzeForSelectedBusiness_);const formType=document.getElementById('form-type');if(formType)formType.addEventListener('change',renderReceiptDetails);const formCategory=document.getElementById('form-category');if(formCategory)formCategory.addEventListener('change',function(){const state=receiptImageState&&receiptImageState.detailState;if(!state)return;const value=formValue('form-category');const items=state.items||[];if(!value||!items.length)return;items.forEach(function(item){const valid=receiptItemCategories_(bootstrapData!.categories,item.businessId,formValue('form-type')).some(function(category){return category.id===value;});if(valid&&(items.length===1||!item.categoryId))item.categoryId=value;});renderReceiptDetails();});const add=document.getElementById('receipt-add-item');if(add)add.addEventListener('click',function(){if(!receiptImageState||!receiptImageState.detailState)return;markReceiptEdited_();addReceiptItem(receiptImageState.detailState,formValue('form-category'));renderReceiptDetails();});const confirm=document.querySelector('#receipt-confirm-mismatch input');if(confirm)confirm.addEventListener('change',function(event){markReceiptEdited_();receiptImageState!.detailState!.confirmMismatch=(event.target! as HTMLInputElement).checked;});}
