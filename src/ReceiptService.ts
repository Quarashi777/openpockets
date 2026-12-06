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

function receiptUserPrompt_(categories: CategoryRow[], today: string, selectedBusinessId: string, timezone: string): string {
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
- "confidence" is your overall confidence in the extracted date, amount and category together.`;
}

function normalizeReceiptResult_(parsed: AiReceiptJson, categories: CategoryRow[], today: string, defaultBusinessId: string): ReceiptAnalysis {
  if (!parsed || parsed.amount === null || !Number.isFinite(Number(parsed.amount))) throw receiptAnalysisFailed_();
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
  return Object.assign({ type: parsed.type as TransactionType, date: date, amount: Number(parsed.amount), vendor: parsed.vendor || '', categoryId: category.id, confidence: confidence }, normalizeReceiptDetails_(parsed, categories, parsed.type!, defaultBusinessId));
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
  const orderDiscount = receiptSatangOrNull_(summary.order_discount !== undefined ? summary.order_discount : summary.receipt_discount, true);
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

function analyzeReceipt(payload: AnalyzeReceiptPayload): ApiResponse<ReceiptAnalysis> {
  return apiCall_(function () {
    const user = requireUser_();
    if (!payload || typeof payload.base64 !== 'string' || !payload.base64 ||
        Math.floor(payload.base64.length * 3 / 4) - (payload.base64.endsWith('==') ? 2 : payload.base64.endsWith('=') ? 1 : 0) > 10 * 1024 * 1024 ||
        payload.mimeType !== 'image/jpeg') throw appError_('VALIDATION_ERROR', 'ไฟล์รูปไม่ถูกต้อง');
    const activeBusinesses = readAll_('businesses').filter((item) => isTrue_(item.active));
    const business = activeBusinesses.find((item) => item.id === payload.businessId);
    if (!business) throw appError_('VALIDATION_ERROR', 'ไม่พบบัญชีนี้');
    const categories = readAll_('categories').filter((item) => isTrue_(item.active) && item.businessId === business.id);
    const settings = readAll_('settings').reduce((result: SettingsMap, item) => { result[item.key] = item.value; return result; }, {});
    const config = aiSettingsFromRows_(settings);
    if (!config.provider || !config.model) throw aiConfigError_();
    if (!categories.length) throw receiptAnalysisFailed_();
    try {
      return receiptAnalyzeWith_(config, categories, business.id, payload as ReceiptImage);
    } catch (error) {
      throw user.role === 'owner' ? error : receiptMemberAiError_(error);
    }
  });
}

function receiptAnalyzeWith_(config: AiConfig, categories: CategoryRow[], businessId: string, image: ReceiptImage): ReceiptAnalysis {
  const today = receiptToday_();
  const general = appGeneralSettings_();
  const input = { system: receiptSystemPrompt_(general), text: receiptUserPrompt_(categories, today, businessId, general.timezone), image: { mimeType: image.mimeType, base64: image.base64 }, maxTokens: AI_MAX_OUTPUT_TOKENS };
  let text = '';
  let stage = 'request';
  try {
    text = String(aiGenerate_(config, input).text || '');
    stage = 'parse';
    const parsed = receiptJsonFromText_(text);
    stage = 'normalize';
    const normalized = normalizeReceiptResult_(parsed, categories, today, businessId);
    normalized.model = aiAuditModel_(config);
    return normalized;
  } catch (error) {
    if (stage === 'request' && error && (error as AppError).code) throw error;
    console.error('Receipt analysis failed at ' + stage + ' (text length ' + text.length + '): ' +
      String(error && (error as AppError).message || error).slice(0, 200) + ' | head: ' + text.slice(0, 300) + ' | tail: ' + text.slice(-300));
    if (error && (error as AppError).code) throw error;
    throw receiptAnalysisFailed_();
  }
}

// The model may wrap the JSON in a code fence or add a sentence before or after it; take the outermost object.
function receiptJsonFromText_(text: string): AiReceiptJson {
  const trimmed = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try { return JSON.parse(trimmed); } catch (error) {
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start < 0 || end <= start) throw error;
    return JSON.parse(trimmed.slice(start, end + 1));
  }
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
    // Only an image is sent to the providers (a missing content type would reach them as null).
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

function saveReceiptImage_(payload: ReceiptImagePayload, transactionId: string): SavedReceiptImage {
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
    const filename = payload.date + '_' + transactionId + '.jpg';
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

// Returns the stored receipt image for the form's thumbnails. The client names a transaction, never a file id, so only
// the image attached to a record that appears in the shared list can be read. iOS blocks the third-party Google cookies
// the drive.google.com/thumbnail URL needs inside the app frame, so the bytes come through here.
const RECEIPT_IMAGE_MAX_BYTES = 8 * 1024 * 1024;

function getReceiptImage(params: ReceiptImageParams): ApiResponse<ReceiptImageData> {
  return apiCall_(function () {
    requireUser_();
    const transactionId = String(params && params.transactionId || '');
    const invalid = () => appError_('VALIDATION_ERROR', 'ไม่พบรูปใบเสร็จ');
    if (!transactionId) throw invalid();
    const transaction = findById_('transactions', transactionId);
    if (!transaction || transaction.status !== 'active') throw invalid();
    const committed = (row: TransactionRow) => row.commitState === '' || row.commitState === 'committed';
    const receiptCommitted = (row: TransactionRow) => !row.receiptId || (() => { const receipt = findById_('receipts', row.receiptId); return Boolean(receipt && receipt.status === 'active' && receipt.commitState === 'committed'); })();
    if (!committed(transaction) || !receiptCommitted(transaction)) throw invalid();
    let owner: TransactionRow | null = transaction;
    // A later installment row shows the first row's receipt, as the list does.
    if (!transaction.receiptFileId && isInstallment_(transaction) && !transaction.receiptId) {
      owner = readAll_('transactions').find((row) => isInstallment_(row) && row.receiptId && row.status === 'active' &&
        row.requestId === transaction.requestId && row.businessId === transaction.businessId) || null;
      if (!owner || !committed(owner) || !receiptCommitted(owner)) throw invalid();
    }
    const fileId = String(owner.receiptFileId || '');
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
