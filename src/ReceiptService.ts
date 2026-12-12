// The currency comes from the owner's settings; with the default it is the original 'Thai Baht (THB)' prompt.
function receiptSystemPrompt_(general: GeneralSettings): string {
  return 'You extract structured data from Thai retail receipts.\nReturn ONLY a JSON object, no markdown fences, no explanation.\nThe receipt may be in Thai or English. Amounts are in ' + general.currencyFormat.name + ' (' + general.currency + ').\nIf a value cannot be read with confidence, use null for that field.\nNever invent a value that is not visible on the receipt.';
}

function receiptApiError_(status: number): AppError {
  const messages: Record<number, string[]> = { 400:['AI_REQUEST','คำขอวิเคราะห์ไม่ถูกต้อง กรุณาลองใหม่'], 401:['AI_AUTH','API key ของ AI ใช้ไม่ได้ กรุณาลงทะเบียน API key ใหม่ในการตั้งค่า'], 403:['AI_FORBIDDEN','ไม่มีสิทธิ์ใช้ AI รุ่นที่ตั้งค่าไว้'], 404:['AI_NOT_FOUND','ไม่พบ AI รุ่นที่ตั้งค่าไว้'], 429:['AI_RATE_LIMIT','ใช้ AI ครบจำนวนที่กำหนดแล้ว กรุณาลองใหม่ภายหลัง'], 503:['AI_OVERLOADED','AI กำลังทำงานหนัก กรุณาลองใหม่ภายหลัง'], 529:['AI_OVERLOADED','AI กำลังทำงานหนัก กรุณาลองใหม่ภายหลัง'] };
  const value = messages[status] || ['AI_FAILED','ไม่สามารถวิเคราะห์ใบเสร็จได้ กรุณากรอกข้อมูลเอง'];
  return appError_(value[0], value[1]);
}

// Status messages default to the owner, who can fix the key; members are told to tell the owner instead.
function receiptMemberAiError_(error: unknown): unknown {
  if (error && (error as AppError).code === 'AI_AUTH') return appError_('AI_AUTH', 'AI ใช้งานไม่ได้ชั่วคราว กรุณาแจ้งเจ้าของระบบ');
  if (error && (error as AppError).code === 'AI_KEY_MISSING') return appError_('AI_KEY_MISSING', 'AI ยังไม่พร้อมใช้งาน กรุณากรอกข้อมูลเองและแจ้งเจ้าของระบบ');
  return error;
}

function receiptAnalysisFailed_(): AppError {
  return appError_('AI_FAILED', 'ไม่สามารถวิเคราะห์ใบเสร็จได้ กรุณากรอกข้อมูลเอง');
}

function receiptToday_(): string {
  return Utilities.formatDate(new Date(), appTimezone_(), 'yyyy-MM-dd');
}

// Extra rules for 2-3 images of one receipt: overlapping screenshots are merged without counting a line twice.
function receiptMultiImagePrompt_(count: number): string {
  return `

The ${count} images are consecutive photos or screenshots of ONE receipt or order, given in order from top to bottom.
Adjacent images may overlap: the same printed lines can appear at the bottom of one image and again at the top of the next.
Multi-image rules:
- Return one merged receipt. Count each printed line only once: a line seen in the overlapping part of two adjacent images is the same line. Decide by the order and position of the lines around it.
- Never merge separate printed lines that are identical (for example the same product bought twice and printed on two lines). Keep each printed line as its own item.
- Date, totals, discounts, coupons, shipping, tax and payment information appear once on the receipt; return them once.
- If the images are orders of several stores, still return ONE JSON object: every summary amount (order_discount, shipping_fee, shipping_discount, payment_total and the others) is the sum over all stores, and items include every store's lines. Do not return one object per store.
- "vendor": every store name printed in the images, in image order, joined with " / " (one name when all images are of the same store). Also return "store_names": [the same names as strings, in image order].
- Also return "overlap_check": {"status":"matched, mismatch, or unknown","suspected_duplicate_items":[1-based positions in items of lines that may be counted twice or wrongly dropped],"note":"short English reason or null"}. Use matched only when the items with the printed discounts, shipping and adjustments add up to the printed order total.`;
}

function receiptUserPrompt_(categories: CategoryRow[], today: string, selectedBusinessId: string, timezone: string, imageCount: number): string {
  const rows = categories.map((category) => '- ' + category.businessId + ' | ' + category.type + ' | ' + category.id + ' | ' + category.nameEn + ' | ' + (category.keywords || '')).join('\n');
  return `Extract the following fields from this receipt image.

Today's date is ${today} (${timezone}).

The user selected business "${selectedBusinessId}" before analysis. Use only that business for the transaction and every item. Do not infer or switch to another business.

Available categories (choose exactly one row and use its type and id):
${rows}

Return JSON containing the legacy fields and these detailed fields:
{"type":"income or expense","date":"YYYY-MM-DD or null","amount":"number or null","vendor":"store name as printed, or null","category_id":"one id from the list above","confidence":"number between 0 and 1","receipt_summary":{"item_subtotal":"decimal string or null","order_discount":"decimal string or null","shipping_fee":"decimal string or null","shipping_discount":"decimal string or null","coupon_scope":"all_products, selected_products, unknown, or none","receipt_tax":"decimal string or null","receipt_tax_mode":"inclusive, exclusive, none, or unknown","receipt_tax_scope":"products_only, all_charges, unknown, or none","rounding":"signed decimal string or null","payment_total":"decimal string or null","payment_status":"confirmed, not_confirmed, or unknown"},"items":[{"name":"printed item name","quantity":"number or null","unit_price":"decimal string or null","base_amount":"decimal string or null","discount":"decimal string or null","tax":"decimal string or null","tax_mode":"inclusive, exclusive, none, or unknown","business_id":"business id belonging to category_id","category_id":"one id from the list above","final_amount":"decimal string or null","order_discount_eligible":"boolean","shipping_eligible":"boolean"}]}

Rules:
- "amount" must be the final transaction total, after discounts, as a plain number without separators or currency symbols.
- A discount may be unsigned or negative in print. Return its magnitude once; never subtract a price that is already discount-adjusted again.
- Do not add inclusive tax to the payment total. Add exclusive tax only where the receipt shows it is not already included.
- Keep item-level and receipt-level discounts, taxes, and rounding separate. Never count the same adjustment twice.
- Return receipt_tax and item tax only when a tax amount is explicitly printed on the receipt or order. If no tax amount is printed, return null and receipt_tax_mode none. Never calculate tax from a tax rate such as 7% VAT.
- For each item, quantity is the number of purchased units, unit_price is the price of one purchased unit, base_amount is quantity multiplied by unit_price before item discounts, and final_amount is the whole line total after item-level discounts and taxes but before order-level discounts, shipping, or receipt-level tax. Never divide final_amount by quantity to invent unit_price.
- Distinguish package-size text in a product name (for example, pieces per pack) from the purchased quantity. Distinguish a crossed-out list price from the actual unit price.
- Use printed labels and arithmetic consistency with item_subtotal to distinguish a unit price from a line total. If the role of a printed price is ambiguous, return null for the ambiguous field instead of guessing.
- Distinguish รวมค่าสินค้า (item subtotal), ค่าจัดส่ง (shipping fee), ส่วนลดค่าจัดส่ง (shipping discount), ใช้โค้ด Shopee แล้ว (applied order coupon), and รวมคำสั่งซื้อ (order total) by label, position, and arithmetic.
- A future delay coupon, unapplied promotion, delivery date, address number, or expected points is not a paid amount, discount, or purchase date.
- If coupon scope, tax scope, payment status, or a printed amount is unclear, return unknown or null; never guess. An order total alone does not prove payment.
- Never invent items, discounts, taxes, or rounding to force totals to match. Preserve null for unreadable values.
- "type" and "category_id" must come from the same category row.
- For each item, return the business_id and category_id from the same available category row. Different items may belong to different businesses.
- If the receipt shows no year, assume the current year. If the printed year looks like a Buddhist Era year (2560-2600), convert it to the Gregorian year by subtracting 543.
- If no category clearly matches, use the id ending in "_other".
- "confidence" is your overall confidence in the extracted date, amount and category together.` + (imageCount > 1 ? receiptMultiImagePrompt_(imageCount) : '');
}

function normalizeReceiptResult_(parsed: AiReceiptJson, categories: CategoryRow[], today: string, defaultBusinessId: string): ReceiptAnalysis {
  if (!parsed || parsed.amount === null || parsed.amount === undefined || !Number.isFinite(receiptJsonNumber_(parsed.amount))) throw receiptAnalysisFailed_();
  if (['income', 'expense'].indexOf(parsed.type!) < 0) throw receiptAnalysisFailed_();
  let category = categories.find((item) => item.id === parsed.category_id && item.type === parsed.type && item.businessId === defaultBusinessId);
  let confidence = Math.max(0, Math.min(1, Number(parsed.confidence) || 0));
  if (!category) {
    category = categories.find((item) => item.type === parsed.type && item.businessId === defaultBusinessId && /_other$/.test(item.id));
    if (!category) throw receiptAnalysisFailed_();
    confidence = 0.3;
  }
  let date = parsed.date;
  if (typeof date === 'string' && /^25(?:6\d|[7-9]\d)-\d{2}-\d{2}$/.test(date)) date = String(Number(date.slice(0, 4)) - 543) + date.slice(4);
  if (date !== null && (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date))) date = null;
  if (date && date > today) date = null;
  const result: ReceiptAnalysis = Object.assign({ type: parsed.type as TransactionType, date: date, amount: receiptJsonNumber_(parsed.amount), vendor: receiptVendor_(parsed), categoryId: category.id, confidence: confidence }, normalizeReceiptDetails_(parsed, categories, parsed.type!, defaultBusinessId));
  if (parsed.overlap_check && typeof parsed.overlap_check === 'object') result.overlapCheck = normalizeReceiptOverlapCheck_(parsed.overlap_check, (result.items || []).length);
  return result;
}

// Several stores in one analysis are kept as one vendor, "A / B / C", in image order.
function receiptVendor_(parsed: AiReceiptJson): string {
  const names = receiptStoreNames_(parsed);
  return names.length ? names.join(' / ') : typeof parsed.vendor === 'string' ? parsed.vendor.trim() : '';
}

// The store list may come as strings, one " / " string, objects with a name field, or an object keyed by image;
// anything unreadable is left out (the vendor is used then).
function receiptStoreNames_(parsed: AiReceiptJson): string[] {
  const raw = parsed.store_names !== undefined && parsed.store_names !== null ? parsed.store_names : (parsed as Record<string, unknown>).stores;
  const list = typeof raw === 'string' ? raw.split(' / ') : Array.isArray(raw) ? raw : raw && typeof raw === 'object' ? Object.keys(raw).map((key) => (raw as Record<string, unknown>)[key]) : [];
  const keys = ['name', 'store_name', 'store', 'shop_name', 'shop', 'seller', 'vendor'];
  return list.map((item) => {
    if (item && typeof item === 'object') {
      const key = keys.find((name) => typeof (item as Record<string, unknown>)[name] === 'string');
      item = key ? (item as Record<string, unknown>)[key] : '';
    }
    return typeof item === 'string' ? item.trim() : '';
  }).filter((name, index, all) => name && all.indexOf(name) === index);
}

function normalizeReceiptOverlapCheck_(check: NonNullable<AiReceiptJson['overlap_check']>, itemCount: number): ReceiptOverlapCheck {
  const positions = (Array.isArray(check.suspected_duplicate_items) ? check.suspected_duplicate_items : []).map(Number)
    .filter((value, index, all) => Number.isInteger(value) && value >= 1 && value <= itemCount && all.indexOf(value) === index);
  return { status: ['matched', 'mismatch', 'unknown'].indexOf(check.status!) >= 0 ? check.status as ReceiptOverlapCheck['status'] : 'unknown', suspectedLineNos: positions, note: typeof check.note === 'string' ? check.note.slice(0, 200) : '' };
}

function receiptSatangOrNull_(value: unknown, discount: boolean): Satang | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = parseSatang_(value);
  return discount ? Math.abs(parsed!) : parsed;
}

// The AI sometimes reports the same tax on both the line items (already inside final_amount) and the receipt.
function receiptTaxAlreadyInItems_(items: AiReceiptItemJson[], receiptTax: Satang | null): boolean {
  let itemTax = 0;
  const included = items.length > 0 && items.every((item) => {
    const base = receiptSatangOrNull_(item.base_amount, false);
    const discount = receiptSatangOrNull_(item.discount, true);
    const tax = receiptSatangOrNull_(item.tax, true);
    const final = receiptSatangOrNull_(item.final_amount, false);
    if (base === null || tax === null || final === null) return false;
    itemTax += tax;
    return final === base - (discount || 0) + tax;
  });
  return included && itemTax === receiptTax;
}

function normalizeReceiptDetails_(parsed: AiReceiptJson, categories: CategoryRow[], type: string, defaultBusinessId: string): { receiptSummary?: ReceiptSummary; items?: ReceiptLineItem[] } {
  if (!parsed.receipt_summary || !Array.isArray(parsed.items)) return {};
  const fallback = categories.find((item) => item.businessId === defaultBusinessId && item.type === type && /_other$/.test(item.id));
  const modes: unknown[] = ['inclusive', 'exclusive', 'none', 'unknown'];
  const mode = (value: unknown) => modes.indexOf(value) >= 0 ? value as string : 'unknown';
  const summary = parsed.receipt_summary;
  const couponScopes: unknown[] = ['all_products', 'selected_products', 'unknown', 'none'];
  const taxScopes: unknown[] = ['products_only', 'all_charges', 'unknown', 'none'];
  const paymentStatuses: unknown[] = ['confirmed', 'not_confirmed', 'unknown'];
  const orderDiscount = receiptSatangOrNull_(summary.order_discount !== undefined && summary.order_discount !== null && summary.order_discount !== '' ? summary.order_discount : summary.receipt_discount, true);
  const receiptTax = receiptSatangOrNull_(summary.receipt_tax, true);
  let receiptTaxMode = mode(summary.receipt_tax_mode);
  if (receiptTaxMode === 'exclusive' && receiptTax! > 0 && receiptTaxAlreadyInItems_(parsed.items, receiptTax)) receiptTaxMode = 'inclusive';
  return {
    receiptSummary: {
      itemSubtotalSatang: receiptSatangOrNull_(summary.item_subtotal, false),
      orderDiscountSatang: orderDiscount,
      receiptDiscountSatang: orderDiscount,
      shippingFeeSatang: receiptSatangOrNull_(summary.shipping_fee, true),
      shippingDiscountSatang: receiptSatangOrNull_(summary.shipping_discount, true),
      couponScope: couponScopes.indexOf(summary.coupon_scope) >= 0 ? summary.coupon_scope : 'unknown',
      receiptTaxSatang: receiptTax,
      receiptTaxMode: receiptTaxMode,
      receiptTaxScope: taxScopes.indexOf(summary.receipt_tax_scope) >= 0 ? summary.receipt_tax_scope : 'unknown',
      roundingSatang: receiptSatangOrNull_(summary.rounding, false),
      paymentTotalSatang: receiptSatangOrNull_(summary.payment_total, false),
      paymentStatus: paymentStatuses.indexOf(summary.payment_status) >= 0 ? summary.payment_status : 'unknown'
    },
    items: parsed.items.map((item, index) => {
      const category = categories.find((candidate) => candidate.id === item.category_id && candidate.businessId === defaultBusinessId && candidate.type === type) || fallback;
      return {
        lineNo: index + 1, name: String(item.name || '').trim(), quantity: item.quantity === null ? null : Number(item.quantity),
        unitPriceSatang: receiptSatangOrNull_(item.unit_price, false), baseAmountSatang: receiptSatangOrNull_(item.base_amount, false),
        discountSatang: receiptSatangOrNull_(item.discount, true), taxSatang: receiptSatangOrNull_(item.tax, true),
        taxMode: mode(item.tax_mode), businessId: defaultBusinessId, categoryId: category ? category.id : '',
        finalAmountSatang: receiptSatangOrNull_(item.final_amount, false),
        orderDiscountEligible: item.order_discount_eligible === true,
        shippingEligible: item.shipping_eligible === true,
        source: 'ai'
      };
    })
  };
}

const RECEIPT_MAX_IMAGES = 3;

// A receipt has 1-3 images in the order they were attached: payload.images, or the single payload.image of older clients.
function receiptPayloadImages_(payload: Partial<ReceiptImagesPayload> | undefined): ReceiptImage[] {
  if (Array.isArray(payload && payload.images)) return payload!.images!;
  return payload && payload.image ? [payload.image] : [];
}

function receiptImagesValid_(images: ReceiptImage[], maxBase64Length: number): boolean {
  return Array.isArray(images) && images.length >= 1 && images.length <= RECEIPT_MAX_IMAGES && images.every((image) => Boolean(image) && image.mimeType === 'image/jpeg' &&
    typeof image.base64 === 'string' && image.base64.length > 0 && image.base64.length <= maxBase64Length);
}

function receiptDecodedSize_(base64: string): number {
  return Math.floor(base64.length * 3 / 4) - (base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0);
}

function analyzeReceipt(payload: AnalyzeReceiptPayload): ApiResponse<ReceiptAnalysis> {
  return apiCall_(function () {
    const user = requireUser_();
    // Older clients send one image as { base64, mimeType }.
    const images = payload && Array.isArray(payload.images) ? payload.images : [payload as ReceiptImage];
    if (!payload || !receiptImagesValid_(images, 16 * 1024 * 1024) || images.some((image) => receiptDecodedSize_(image.base64) > 10 * 1024 * 1024)) throw appError_('VALIDATION_ERROR', 'ไฟล์รูปไม่ถูกต้อง');
    const activeBusinesses = readAll_('businesses').filter((item) => isTrue_(item.active));
    const business = activeBusinesses.find((item) => item.id === payload.businessId);
    if (!business) throw appError_('VALIDATION_ERROR', 'ไม่พบบัญชีนี้');
    const categories = readAll_('categories').filter((item) => isTrue_(item.active) && item.businessId === business.id);
    const settings = readAll_('settings').reduce((result: SettingsMap, item) => { result[item.key] = item.value; return result; }, {});
    const config = aiSettingsFromRows_(settings);
    if (!config.provider || !config.model) throw aiConfigError_();
    if (!categories.length) throw receiptAnalysisFailed_();
    try {
      return receiptAnalyzeWith_(config, categories, business.id, images);
    } catch (error) {
      throw user.role === 'owner' ? error : receiptMemberAiError_(error);
    }
  });
}

// All images go in one request; every registered provider accepts several images in one message.
function receiptAnalyzeWith_(config: AiConfig, categories: CategoryRow[], businessId: string, images: ReceiptImage[] | ReceiptImage): ReceiptAnalysis {
  if (!Array.isArray(images)) images = [images];
  const today = receiptToday_();
  const general = appGeneralSettings_();
  const input = { system: receiptSystemPrompt_(general), text: receiptUserPrompt_(categories, today, businessId, general.timezone, images.length), images: images.map((image) => ({ mimeType: image.mimeType, base64: image.base64 })), maxTokens: AI_MAX_OUTPUT_TOKENS };
  let text = '';
  let stage = 'request';
  try {
    text = String(aiGenerate_(config, input).text || '');
    stage = 'parse';
    const parsed = receiptJsonFromText_(text);
    stage = 'normalize';
    const normalized = normalizeReceiptResult_(parsed, categories, today, businessId);
    if (parsed.partial_stores) normalized.partialStores = true;
    if (images.length > 1 && !normalized.vendor && console.log) console.log('Receipt analysis returned no store name (images ' + images.length + '): keys ' + Object.keys(parsed).join(',') + ' | store_names ' + JSON.stringify(parsed.store_names === undefined ? null : parsed.store_names).slice(0, 200));
    normalized.model = aiAuditModel_(config);
    return normalized;
  } catch (error) {
    if (stage === 'request' && error && (error as AppError).code) throw error;
    console.error('Receipt analysis failed at ' + stage + ' (images ' + images.length + ', text length ' + text.length + '): ' +
      String(error && (error as AppError).message || error).slice(0, 200) + ' | head: ' + text.slice(0, 300) + ' | tail: ' + text.slice(-300));
    if (error && (error as AppError).code) throw error;
    throw receiptAnalysisFailed_();
  }
}

// The model may wrap the JSON in a code fence or add a sentence before or after it, or answer with one object per store
// (one after another, or in an array): every receipt object is read and added up into one.
function receiptJsonFromText_(text: string): AiReceiptJson {
  const trimmed = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  let whole: unknown;
  try { whole = JSON.parse(trimmed); } catch (error) {
    const found = receiptJsonObjects_(trimmed);
    if (!found.objects.length) throw error;
    return receiptMergeJson_(found.objects, found.truncated);
  }
  return Array.isArray(whole) ? receiptMergeJson_(whole.filter((item) => item && typeof item === 'object'), false) : receiptNestedStores_(whole as AiReceiptJson);
}

// One object that lists each store's totals inside (for example "stores": [{store_name, amount, receipt_summary}, ...]) while
// its own summary is one store's: the totals are added up from the list. The items stay as given (they cover every store).
function receiptNestedStores_(parsed: AiReceiptJson): AiReceiptJson {
  if (!parsed || typeof parsed !== 'object') return parsed;
  const record = parsed as Record<string, unknown>;
  const key = Object.keys(record).find((name) => name !== 'items' && Array.isArray(record[name]) && (record[name] as unknown[]).length > 1 &&
    (record[name] as unknown[]).every((item) => item && typeof item === 'object' && ('receipt_summary' in (item as object) || 'payment_total' in (item as object))));
  if (!key) return parsed;
  const all = record[key] as AiReceiptJson[];
  // A store whose payment cannot be worked out is left out of the totals and flagged.
  const stores = all.filter((store) => Number.isFinite(receiptStorePayment_(store)));
  const names = parsed.store_names ? receiptStoreNames_(parsed) : receiptStoreNames_({ store_names: all } as AiReceiptJson);
  const total = stores.reduce((sum, store) => sum + receiptStorePayment_(store), 0);
  const topItems = Array.isArray(parsed.items) && parsed.items.length ? parsed.items : null;
  const merged: AiReceiptJson = Object.assign({}, parsed, { receipt_summary: Object.assign({}, parsed.receipt_summary || {}, receiptSumSummaries_(stores)),
    amount: String(Math.round(total * 100) / 100), store_names: names.length ? names : parsed.store_names,
    items: topItems || ([] as AiReceiptItemJson[]).concat(...all.map((store) => Array.isArray(store.items) ? store.items : [])) });
  if (stores.length < all.length) merged.partial_stores = true;
  return merged;
}

// What one store was paid: its printed total, else its amount, else worked out from its own summary
// (items − order discount + shipping − shipping discount, items from its lines when no subtotal) when that summary shows
// any amount. NaN when unknown.
function receiptStorePayment_(store: AiReceiptJson): number {
  const summary = receiptStoreSummary_(store);
  const given = (value: unknown) => value !== null && value !== undefined && value !== '';
  if (given(summary.payment_total) && Number.isFinite(receiptJsonNumber_(summary.payment_total))) return receiptJsonNumber_(summary.payment_total);
  // Lines alone say nothing about the store's discounts: work it out only when its summary shows some amount.
  if (![summary.item_subtotal, summary.order_discount, summary.shipping_fee, summary.shipping_discount].some(given)) return NaN;
  const lines = Array.isArray(store.items) ? store.items : [];
  const subtotal = given(summary.item_subtotal) ? receiptJsonNumber_(summary.item_subtotal)
    : lines.length ? lines.reduce((sum, item) => sum + receiptJsonNumber_(item.final_amount), 0) : NaN;
  const part = (value: unknown) => (given(value) ? receiptJsonNumber_(value) : 0);
  const total = subtotal - part(summary.order_discount) + part(summary.shipping_fee) - part(summary.shipping_discount);
  return Number.isFinite(total) ? Math.round(total * 100) / 100 : NaN;
}

// One store's summary: receipt_summary, or the same fields put flat on the store's object; a store that prints no order
// total (payment_total null) pays its amount.
function receiptStoreSummary_(store: AiReceiptJson): AiReceiptSummaryJson {
  const summary: AiReceiptSummaryJson = {};
  RECEIPT_SUMMARY_AMOUNTS_.concat(RECEIPT_SUMMARY_TEXTS_).forEach((key) => {
    const value = (store as Record<string, unknown>)[key];
    if (value !== undefined) (summary as Record<string, unknown>)[key] = value;
  });
  Object.assign(summary, store.receipt_summary && typeof store.receipt_summary === 'object' ? store.receipt_summary : {});
  if ((summary.order_discount === undefined || summary.order_discount === null || summary.order_discount === '') && summary.receipt_discount !== undefined) summary.order_discount = summary.receipt_discount;
  delete summary.receipt_discount;
  const missing = (value: unknown) => value === null || value === undefined || value === '' || !Number.isFinite(receiptJsonNumber_(value));
  if (missing(summary.payment_total) && !missing(store.amount)) summary.payment_total = store.amount;
  return summary;
}

// The stores' summaries added up: amounts summed, a text field kept when every store says the same, otherwise unknown.
function receiptSumSummaries_(stores: AiReceiptJson[]): AiReceiptSummaryJson {
  const summaries = stores.map((store) => Object.assign(receiptStoreSummary_(store), { payment_total: String(receiptStorePayment_(store)) }));
  const summary: AiReceiptSummaryJson = {};
  RECEIPT_SUMMARY_AMOUNTS_.forEach((key) => {
    const values = summaries.map((item) => item[key]).filter((value) => value !== null && value !== undefined && value !== '');
    if (!values.length) return;
    const total = values.reduce((sum: number, value) => sum + receiptJsonNumber_(value), 0);
    (summary as Record<string, unknown>)[key] = Number.isFinite(total) ? String(Math.round(total * 100) / 100) : null;
  });
  RECEIPT_SUMMARY_TEXTS_.forEach((key) => {
    const values = summaries.map((item) => item[key]).filter((value) => value !== undefined);
    if (values.length) (summary as Record<string, unknown>)[key] = values.every((value) => value === values[0]) ? values[0] : (key === 'payment_status' ? values[0] : 'unknown');
  });
  return summary;
}

// Every top-level {...} in the text that parses and looks like a receipt; truncated when an object never closes.
function receiptJsonObjects_(text: string): { objects: AiReceiptJson[]; truncated: boolean } {
  const objects: AiReceiptJson[] = [];
  let at = text.indexOf('{');
  while (at >= 0) {
    const part = receiptFirstJsonObject_(text, at);
    if (!part) return { objects: objects, truncated: true };
    try {
      const value = JSON.parse(part);
      if (value && typeof value === 'object' && ('amount' in value || 'items' in value || 'receipt_summary' in value)) objects.push(value);
    } catch (_ignored) { /* a sentence with braces, not JSON */ }
    at = text.indexOf('{', at + part.length);
  }
  return { objects: objects, truncated: false };
}

const RECEIPT_SUMMARY_AMOUNTS_: (keyof AiReceiptSummaryJson)[] = ['item_subtotal', 'order_discount', 'receipt_discount', 'shipping_fee', 'shipping_discount', 'receipt_tax', 'rounding', 'payment_total'];
const RECEIPT_SUMMARY_TEXTS_: (keyof AiReceiptSummaryJson)[] = ['coupon_scope', 'receipt_tax_mode', 'receipt_tax_scope', 'payment_status'];

// One receipt from one object per store: amounts, summary amounts and items added up, store names joined in order.
// An object without a readable amount or of another type cannot be added; it is left out and partial_stores is set.
function receiptMergeJson_(objects: AiReceiptJson[], truncated: boolean): AiReceiptJson {
  const usable = objects.filter((item) => Number.isFinite(receiptStorePayment_(item)));
  const kept = usable.filter((item) => item.type === usable.concat(objects)[0].type);
  const partial = truncated || kept.length < objects.length;
  if (kept.length <= 1) return Object.assign({}, kept[0] || objects[0], partial ? { partial_stores: true } : {});
  const names: string[] = [];
  kept.forEach((item) => receiptStoreNames_(item).concat(typeof item.vendor === 'string' && !receiptStoreNames_(item).length ? [item.vendor.trim()] : [])
    .forEach((name) => { if (name && names.indexOf(name) < 0) names.push(name); }));
  const summary = receiptSumSummaries_(kept);
  const first = kept[0];
  const merged: AiReceiptJson = { type: first.type, date: (kept.find((item) => item.date) || first).date, category_id: first.category_id,
    amount: String(Math.round(kept.reduce((sum, item) => sum + receiptStorePayment_(item), 0) * 100) / 100),
    vendor: names.join(' / '), store_names: names, confidence: Math.min.apply(null, kept.map((item) => Number(item.confidence) || 0)),
    receipt_summary: summary, items: ([] as AiReceiptItemJson[]).concat(...kept.map((item) => Array.isArray(item.items) ? item.items : [])) };
  if (partial) merged.partial_stores = true;
  return merged;
}

function receiptJsonNumber_(value: unknown): number {
  return typeof value === 'number' ? value : Number(String(value).replace(/,/g, '').trim());
}

// The first balanced {...} from start, skipping braces inside JSON strings; '' when it never closes.
function receiptFirstJsonObject_(text: string, start: number): string {
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const ch = text.charAt(i);
    if (inString) {
      if (ch === '\\') i++;
      else if (ch === '"') inString = false;
    } else if (ch === '"') inString = true;
    else if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) return text.slice(start, i + 1);
  }
  return '';
}

// Owner-only manual tool: analyzes one stored receipt image with several provider/model pairs and returns the results side by side.
// Nothing is written to the sheets. Run it from the Apps Script editor with the AI_COMPARE_CONFIG script property set to
// {"fileId":"<Drive file id>","businessId":"household","targets":[{"provider":"anthropic","model":"claude-haiku-5-5","effort":"low"}, ...]}.
function compareReceiptModels(payload?: ReceiptModelComparisonRequest): ApiResponse<{ fileId: string; businessId: string; results: ReceiptModelComparison[] }> {
  return apiCall_(function () {
    requireOwner_();
    const request: ReceiptModelComparisonRequest = payload && payload.targets ? payload : JSON.parse(PropertiesService.getScriptProperties().getProperty('AI_COMPARE_CONFIG') || '{}');
    const business = readAll_('businesses').find((item) => item.id === request.businessId && isTrue_(item.active));
    if (!business || !Array.isArray(request.targets) || !request.targets.length || request.targets.length > 6) throw appError_('VALIDATION_ERROR', 'ข้อมูลไม่ถูกต้อง');
    const categories = readAll_('categories').filter((item) => isTrue_(item.active) && item.businessId === business.id);
    const blob = DriveApp.getFileById(String(request.fileId || '')).getBlob();
    // As in getReceiptImage: only an image is sent to the providers (a missing content type would reach them as null).
    const mimeType = String(blob.getContentType() || '');
    if (!/^image\//.test(mimeType)) throw appError_('VALIDATION_ERROR', 'ข้อมูลไม่ถูกต้อง');
    const image = { mimeType: mimeType, base64: Utilities.base64Encode(blob.getBytes()) };
    const baseUrl = aiStoredBaseUrl_();
    const results = request.targets.map((target) => {
      const started = Date.now();
      const row: ReceiptModelComparison = { provider: String(target.provider || ''), model: String(target.model || ''), effort: String(target.effort || '') };
      try {
        const result = receiptAnalyzeWith_(aiValidatedConfig_(target, baseUrl), categories, business.id, image);
        Object.assign(row, { ok: true, vendor: result.vendor, date: result.date, amount: result.amount, categoryId: result.categoryId, confidence: result.confidence,
          items: (result.items || []).map((item) => ({ name: item.name, quantity: item.quantity, finalAmountSatang: item.finalAmountSatang, categoryId: item.categoryId })) });
      } catch (error) {
        Object.assign(row, { ok: false, error: error && (error as AppError).code ? (error as AppError).code : 'INTERNAL_ERROR' });
      }
      row.seconds = Math.round((Date.now() - started) / 100) / 10;
      console.log('Receipt comparison ' + JSON.stringify(row));
      return row;
    });
    return { fileId: request.fileId, businessId: business.id, results: results };
  });
}

// The stage and Drive's own error text (no image data, keys or ids from the request) for the execution log.
function logReceiptStorageIssue_(stage: string, error: unknown): void {
  console.error('Receipt image storage issue at ' + stage + ': ' + String(error && ((error as Error).name ? (error as Error).name + ': ' : '') + (error && (error as Error).message || error)).slice(0, 300));
}

// The file counts against the signed-in user's own Drive storage (the web app runs as that user), even in the owner's folder.
// DriveApp exceptions carry no error code and their text follows the account language, so the account's own storage
// numbers are checked first (any language); the "limit exceeded" text (Thai, English, Japanese) also counts, since the
// numbers can lag behind the upload that failed.
function isDriveStorageFull_(error: unknown): boolean {
  try {
    const limit = Number(DriveApp.getStorageLimit());
    const used = Number(DriveApp.getStorageUsed());
    if (limit > 0 && used >= limit * 0.999) return true;
  } catch (storageError) { /* numbers unavailable; fall back to the text */ }
  return /เกินขีดจำกัด|limit exceeded|storage quota|quota exceeded|上限|容量/i.test(String(error && (error as Error).message || error || ''));
}

function getOrCreateFolder_(parent: GoogleAppsScript.Drive.Folder, name: string): GoogleAppsScript.Drive.Folder {
  const matches = parent.getFoldersByName(name);
  return matches.hasNext() ? matches.next() : parent.createFolder(name);
}

// Receipt writer (src/ReceiptWriter.ts, docs/08). Script Properties: RECEIPT_WRITER_URL (set by the owner in the settings
// screen; with no URL images are saved as the signed-in user) and RECEIPT_WRITER_SECRET (made when the URL is saved). With a
// URL but no secret nothing is saved (as when the writer fails). The values are never logged or returned.
function receiptWriterConfig_(): ReceiptWriterConfig | null {
  const properties = PropertiesService.getScriptProperties();
  const url = properties.getProperty('RECEIPT_WRITER_URL');
  if (!url) return null;
  const secret = properties.getProperty('RECEIPT_WRITER_SECRET');
  if (!secret) {
    console.error('Receipt writer is selected but its settings are incomplete');
    throw appError_('RECEIPT_STORAGE_ACCESS', 'การตั้งค่าที่เก็บรูปใบเสร็จไม่ครบถ้วน กรุณาติดต่อเจ้าของ');
  }
  return { url: url, secret: secret };
}

function receiptWriterHex_(bytes: number[]): string {
  return bytes.map((b) => ((b + 256) % 256).toString(16).padStart(2, '0')).join('');
}

// Same canonical form as writerSign_ in src/ReceiptWriter.ts.
function receiptWriterSign_(fields: string[], secret: string): string {
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(fields.join('\n'), secret));
}

function receiptWriterPost_(config: ReceiptWriterConfig, body: object): ReceiptWriterReply {
  const response = UrlFetchApp.fetch(config.url, { method: 'post', contentType: 'application/json', payload: JSON.stringify(body), muteHttpExceptions: true, followRedirects: true });
  try { return JSON.parse(response.getContentText()); } catch (error) { return { ok: false, error: 'HTTP_' + response.getResponseCode() }; }
}

// The writer's error kind as the app's error. No fallback to saving as the signed-in user when the writer fails: that would
// quietly create member-owned images again.
function receiptWriterFailure_(result: ReceiptWriterReply | null): AppError {
  console.error('Receipt writer refused or failed: ' + String(result && result.error || 'UNKNOWN').slice(0, 40));
  if (result && result.error === 'STORAGE_QUOTA') return appError_('RECEIPT_STORAGE_QUOTA', 'พื้นที่ Google Drive ของเจ้าของเต็มแล้ว กรุณาติดต่อเจ้าของ');
  return appError_('RECEIPT_STORAGE_ACCESS', 'ไม่สามารถเข้าถึงโฟลเดอร์เก็บรูปใบเสร็จได้ กรุณาติดต่อเจ้าของ');
}

// Callers undo a failed save with file.setTrashed(true); the writer trashes only files it created minutes ago.
function receiptWriterFile_(config: ReceiptWriterConfig, fileId: string, url: string): SavedReceiptImage {
  const file = { getId: () => fileId, setTrashed: () => {
    const trashTs = String(Date.now()); const trashNonce = Utilities.getUuid();
    const trashBody = { action: 'trash', ts: trashTs, nonce: trashNonce, fileId: fileId, sig: receiptWriterSign_(['trash', trashTs, trashNonce, fileId], config.secret) };
    let trashed: ReceiptWriterReply;
    try { trashed = receiptWriterPost_(config, trashBody); } catch (error) { trashed = { ok: false, error: 'FETCH_FAILED' }; }
    if (!trashed || !trashed.ok) console.error('Receipt writer could not trash a rolled-back image: ' + String(trashed && trashed.error || 'UNKNOWN').slice(0, 40));
  } };
  return { file: file, fileId: fileId, url: url };
}

// At most this much base64 goes to the writer in one request (its WRITER_MAX_BATCH_BASE64_); more is sent in further requests.
const RECEIPT_WRITER_BATCH_BASE64 = 20 * 1024 * 1024;

// The images in attach order, grouped so each request stays within RECEIPT_WRITER_BATCH_BASE64.
function receiptWriterBatches_(images: ReceiptImage[]): ReceiptImage[][] {
  return images.reduce((batches: ReceiptImage[][], image) => {
    const last = batches[batches.length - 1];
    const size = last ? last.reduce((total, item) => total + item.base64.length, 0) : 0;
    if (last && size + image.base64.length <= RECEIPT_WRITER_BATCH_BASE64) last.push(image); else batches.push([image]);
    return batches;
  }, []);
}

// Sends the images to the writer in one request (create_many) and returns them in the same order. The writer trashes
// the files of a request that fails part way, so a failure leaves nothing from this request.
function saveReceiptImagesViaWriter_(config: ReceiptWriterConfig, payload: ReceiptImagesPayload, images: ReceiptImage[], transactionId: string): SavedReceiptImage[] {
  const ts = String(Date.now()); const nonce = Utilities.getUuid();
  const base64 = images.map((image) => image.base64);
  const digests = base64.map((value) => receiptWriterHex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, value)));
  const body = { action: 'create_many', ts: ts, nonce: nonce, businessId: payload.businessId, date: payload.date, transactionId: transactionId, images: base64,
    sig: receiptWriterSign_(['create_many', ts, nonce, payload.businessId, payload.date, transactionId, String(base64.length)].concat(digests), config.secret) };
  let result: ReceiptWriterReply;
  try { result = receiptWriterPost_(config, body); } catch (error) { result = { ok: false, error: 'FETCH_FAILED' }; }
  const files = result && result.ok && Array.isArray(result.files) ? result.files : null;
  if (!files || files.length !== images.length || files.some((file) => !file || !file.fileId)) {
    // A reply that is ok but malformed still made files: they are trashed before failing.
    if (files) files.forEach((file) => { if (file && file.fileId) receiptWriterFile_(config, String(file.fileId), '').file.setTrashed(true); });
    throw receiptWriterFailure_(result && result.ok ? { ok: false, error: 'BAD_REPLY' } : result);
  }
  return files.map((file) => receiptWriterFile_(config, String(file.fileId), String(file.url || '')));
}

// Saves every image of the payload in order. If one fails, the ones already saved are trashed, so no file is left behind.
// The result has the shape of one saved image: ids and urls joined with ',' in attach order (an older single value reads as one image).
function saveReceiptImages_(payload: ReceiptImagesPayload, transactionId: string): SavedReceiptImages {
  const saved: SavedReceiptImage[] = [];
  const trashAll = () => saved.forEach((item) => { try { item.file.setTrashed(true); } catch (error) { logReceiptStorageIssue_('rollback', error); } });
  try {
    const writer = receiptWriterConfig_();
    if (writer) receiptWriterBatches_(receiptPayloadImages_(payload)).forEach((batch) => saveReceiptImagesViaWriter_(writer, payload, batch, transactionId).forEach((item) => saved.push(item)));
    else receiptPayloadImages_(payload).forEach((image, index) => saved.push(saveReceiptImage_(Object.assign({}, payload, { image: image }), transactionId, index ? '_' + (index + 1) : '')));
  } catch (error) {
    trashAll();
    throw error;
  }
  return { file: { setTrashed: trashAll }, files: saved, fileId: saved.map((item) => item.fileId).join(','), url: saved.map((item) => item.url).join(',') };
}

function receiptListValues_(value: unknown): string[] {
  return String(value || '').split(',').map((part) => part.trim()).filter(Boolean);
}

// Saves as the signed-in user; with the writer set, saveReceiptImages_ sends the images to it instead.
function saveReceiptImage_(payload: ReceiptImagePayload, transactionId: string, nameSuffix?: string): SavedReceiptImage {
  const rootId = (readAll_('settings').find((item) => item.key === 'drive_root_folder_id') || {}).value;
  if (!rootId) throw appError_('CONFIG_ERROR', 'ยังไม่ได้ตั้งค่าโฟลเดอร์ใบเสร็จ');
  let stage = 'business_folder';
  try {
    const business = findById_('businesses', payload.businessId);
    // An AppError passes through the catch below unchanged, so a missing row is not reported as a folder access problem.
    if (!business) throw appError_('VALIDATION_ERROR', 'ไม่พบบัญชีนี้');
    let businessFolder: GoogleAppsScript.Drive.Folder | null = null;
    // The web app runs as the signed-in user. A stored folder id may point at a folder only the owner can open,
    // so a member falls back to the shared root/<business id> folder instead of failing.
    if (business.driveFolderId) {
      try { businessFolder = DriveApp.getFolderById(business.driveFolderId); } catch (error) { logReceiptStorageIssue_('business_folder', error); }
    }
    if (!businessFolder) {
      stage = 'root_folder';
      const root = DriveApp.getFolderById(rootId as string);
      stage = 'business_folder';
      businessFolder = getOrCreateFolder_(root, payload.businessId);
      // Remembering the id only saves a lookup next time; a member who cannot write the businesses sheet still saves.
      if (!business.driveFolderId) {
        // Cast: the test fakes of a Drive folder carry id instead of getId(); the real Folder always has getId().
        try { updateRow_('businesses', payload.businessId, { driveFolderId: businessFolder.getId ? businessFolder.getId() : (businessFolder as unknown as { id: string }).id }); } catch (error) { logReceiptStorageIssue_('business_folder_id', error); }
      }
    }
    stage = 'month_folder';
    const monthFolder = getOrCreateFolder_(businessFolder, payload.date.slice(0, 7));
    const filename = payload.date + '_' + transactionId + (nameSuffix || '') + '.jpg';
    stage = 'image_decode';
    const blob = Utilities.newBlob(Utilities.base64Decode(payload.image.base64), 'image/jpeg', filename);
    stage = 'file_create';
    const file = monthFolder.createFile(blob);
    stage = 'file_metadata';
    return { file: file, fileId: file.getId(), url: file.getUrl() };
  } catch (error) {
    if (error && (error as AppError).code) throw error;
    logReceiptStorageIssue_(stage, error);
    if (stage === 'file_create' && isDriveStorageFull_(error)) throw appError_('RECEIPT_STORAGE_QUOTA', 'พื้นที่ Google Drive ของบัญชีคุณเต็มแล้ว กรุณาลบไฟล์ที่ไม่ใช้หรือเพิ่มพื้นที่ แล้วลองบันทึกอีกครั้ง');
    throw appError_('RECEIPT_STORAGE_ACCESS', 'ไม่สามารถเข้าถึงโฟลเดอร์เก็บรูปใบเสร็จได้ กรุณาติดต่อเจ้าของ');
  }
}

// Returns one stored receipt image for the in-app viewer and thumbnails. The client names a transaction and a position,
// never a file id, so only images attached to a record that appears in the shared list can be read. iOS blocks the
// third-party Google cookies the drive.google.com/thumbnail URL needs inside the app frame, so the bytes come through here.
const RECEIPT_IMAGE_MAX_BYTES = 4 * 1024 * 1024;

function getReceiptImage(params: ReceiptImageParams): ApiResponse<ReceiptImage> {
  return apiCall_(function () {
    requireUser_();
    const transactionId = String(params && params.transactionId || '');
    const index = Number(params && params.index);
    const invalid = () => appError_('VALIDATION_ERROR', 'ไม่พบรูปใบเสร็จ');
    if (!transactionId || !Number.isInteger(index) || index < 0 || index >= RECEIPT_MAX_IMAGES) throw invalid();
    const transaction = findById_('transactions', transactionId);
    if (!transaction || transaction.status !== 'active') throw invalid();
    const committed = (row: TransactionRow) => row.commitState === '' || row.commitState === 'committed';
    const receiptCommitted = (row: TransactionRow) => !row.receiptId || (() => { const receipt = findById_('receipts', row.receiptId); return Boolean(receipt && receipt.status === 'active' && receipt.commitState === 'committed'); })();
    if (!committed(transaction) || !receiptCommitted(transaction)) throw invalid();
    let owner: TransactionRow | null = transaction;
    // A later installment row shows the first row's receipt, as the list does.
    if (!receiptListValues_(transaction.receiptFileId).length && isInstallment_(transaction) && !transaction.receiptId) {
      owner = readAll_('transactions').find((row) => isInstallment_(row) && row.receiptId && row.status === 'active' &&
        row.requestId === transaction.requestId && row.businessId === transaction.businessId) || null;
      if (!owner || !committed(owner) || !receiptCommitted(owner)) throw invalid();
    }
    const fileId = receiptListValues_(owner.receiptFileId)[index];
    if (!fileId) throw invalid();
    let blob: GoogleAppsScript.Base.Blob;
    try { blob = DriveApp.getFileById(fileId).getBlob(); } catch (error) {
      logReceiptStorageIssue_('image_read', error);
      throw appError_('RECEIPT_IMAGE_UNAVAILABLE', 'โหลดรูปไม่ได้ กรุณาเปิดใน Google Drive');
    }
    const mimeType = String(blob.getContentType() || '');
    const bytes = blob.getBytes();
    if (!/^image\//.test(mimeType) || bytes.length > RECEIPT_IMAGE_MAX_BYTES) throw appError_('RECEIPT_IMAGE_UNAVAILABLE', 'โหลดรูปไม่ได้ กรุณาเปิดใน Google Drive');
    return { mimeType: mimeType, base64: Utilities.base64Encode(bytes) };
  });
}
