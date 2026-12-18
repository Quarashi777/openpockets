function isValidDateString_(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false;
  const parts = value.split('-').map(Number);
  const date = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  return date.getUTCFullYear() === parts[0] && date.getUTCMonth() === parts[1] - 1 && date.getUTCDate() === parts[2];
}

function productNamesByTransactionId_(receiptItems: ReceiptItemRow[] | undefined): Record<string, string[]> {
  return (receiptItems || []).reduce((result: Record<string, string[]>, item) => {
    const name = String(item.name || '').trim();
    if (item.status !== 'active' || item.lineKind === 'shipping' || !name) return result;
    const names = result[item.transactionId] || (result[item.transactionId] = []);
    if (names.indexOf(name) < 0) names.push(name);
    return result;
  }, {});
}

// Installment rows of one purchase share request_id and business_id with the first row, which alone carries the receipt.
function installmentSourcesByKey_(transactions: TransactionRow[]): Record<string, TransactionRow> {
  return transactions.reduce((result: Record<string, TransactionRow>, row) => {
    if (isInstallment_(row) && row.receiptId && row.status === 'active') result[row.requestId + '|' + row.businessId] = row;
    return result;
  }, {});
}

// Ids of later installment rows whose purchase is not committed yet. The first row (or its receipt) is committed last,
// so a split stopped part way lists none of its rows. The source is the receipt row from installmentSourcesByKey_ or,
// for a manual purchase, its first row, which is written before its copies.
function waitingInstallmentIds_(transactions: TransactionRow[], isCommitted: (transaction: TransactionRow) => boolean): Record<string, boolean> {
  const active = transactions.filter((row) => row.status === 'active');
  const sources = installmentSourcesByKey_(active);
  active.forEach((row) => { if (!row.receiptId && !sources[row.requestId + '|' + row.businessId]) sources[row.requestId + '|' + row.businessId] = row; });
  return active.reduce((result: Record<string, boolean>, row) => {
    const source = sources[row.requestId + '|' + row.businessId];
    if (isInstallment_(row) && !row.receiptId && source !== row && !isCommitted(source)) result[row.id] = true;
    return result;
  }, {});
}

// Later installment rows borrow the first row's product names and receipt link for display only.
function transactionForClient_(transaction: TransactionRow, businesses: BusinessRow[], categories: CategoryRow[], users: UserRow[], productNamesByTransactionId: Record<string, string[]>, installmentSources: Record<string, TransactionRow>): ClientTransaction {
  const source = isInstallment_(transaction) && !transaction.receiptId ? (installmentSources || {} as Record<string, TransactionRow>)[transaction.requestId + '|' + transaction.businessId] : null;
  const productNames = (productNamesByTransactionId || {} as Record<string, string[]>)[transaction.id] || (source && (productNamesByTransactionId || {} as Record<string, string[]>)[source.id]) || [];
  const business = businesses.find((item) => item.id === transaction.businessId) || {} as Partial<BusinessRow>;
  const category = categories.find((item) => item.id === transaction.categoryId) || {} as Partial<CategoryRow>;
  const user = users.find((item) => String(item.email).toLowerCase() === String(transaction.createdBy).toLowerCase()) || {} as Partial<UserRow>;
  return {
    id: transaction.id,
    businessId: transaction.businessId,
    businessNameTh: business.nameTh || '',
    businessNameEn: business.nameEn || '',
    type: transaction.type,
    date: transaction.date,
    amount: Number(transaction.amount),
    categoryId: transaction.categoryId,
    categoryNameTh: category.nameTh || '',
    categoryNameEn: category.nameEn || '',
    productName: productNames.join(', ') || (isInstallment_(transaction) ? String(transaction.vendor || '') : ''),
    vendor: transaction.vendor || '',
    note: transaction.note || '',
    paymentMethod: transaction.paymentMethod || '',
    installmentMonths: Number(transaction.installmentMonths) || 0,
    receiptTaxSatang: Number(transaction.receiptTaxSatang) || 0,
    inputMethod: transaction.inputMethod,
    receiptUrl: transaction.receiptUrl || '',
    installmentReceiptUrl: source ? source.receiptUrl || '' : '',
    createdBy: transaction.createdBy,
    createdByName: user.displayName || transaction.createdBy,
    createdAt: transaction.createdAt,
    updatedAt: transaction.updatedAt,
    aiConfidence: transaction.aiConfidence === '' ? '' : Number(transaction.aiConfidence)
  };
}

function listTransactions(params: ListTransactionsParams): ApiResponse<TransactionList> {
  return apiCall_(function () {
    const context = readDashboardContext_();
    params = params || {} as ListTransactionsParams;
    if (!isValidDateString_(params.from) || !isValidDateString_(params.to) || params.from > params.to) {
      throw appError_('VALIDATION_ERROR', 'วันที่ไม่ถูกต้อง');
    }
    if (params.type && ['income', 'expense'].indexOf(params.type) === -1) {
      throw appError_('VALIDATION_ERROR', 'ประเภทไม่ถูกต้อง');
    }
    const businesses = context.businesses;
    if (params.businessId !== 'ALL' && !businesses.some((business) => business.id === params.businessId)) {
      throw appError_('VALIDATION_ERROR', 'ไม่พบบัญชีนี้');
    }
    const categories = context.categories;
    const users = context.users;
    const productNamesByTransactionId = productNamesByTransactionId_(context.receiptItems);
    const committedReceipts = committedReceiptIds_(context.receipts);
    const installmentSources = installmentSourcesByKey_(context.transactions.filter((transaction) => transactionIsCommitted_(transaction, committedReceipts)));
    const waiting = waitingInstallmentIds_(context.transactions, (transaction) => transactionIsCommitted_(transaction, committedReceipts));
    const filtered = context.transactions.filter((transaction) =>
      transaction.status === 'active' &&
      transactionIsCommitted_(transaction, committedReceipts) && !waiting[transaction.id] &&
      transaction.date >= params.from && transaction.date <= params.to &&
      (params.businessId === 'ALL' || transaction.businessId === params.businessId) &&
      (!params.type || transaction.type === params.type) &&
      (!params.categoryId || transaction.categoryId === params.categoryId)
    ).sort((left, right) => right.date.localeCompare(left.date) || String(right.createdAt).localeCompare(String(left.createdAt)));
    const summary = filtered.reduce((result, transaction) => {
      result[transaction.type] += Number(transaction.amount);
      return result;
    }, { income: 0, expense: 0 });
    const offset = Math.max(0, Number(params.offset) || 0);
    const limit = Math.min(200, Math.max(1, Number(params.limit) || 50));
    return {
      items: filtered.slice(offset, offset + limit).map((transaction) => transactionForClient_(transaction, businesses, categories, users, productNamesByTransactionId, installmentSources)),
      total: filtered.length,
      summary: { income: summary.income, expense: summary.expense, net: summary.income - summary.expense }
    };
  });
}

function blankReceiptValue_(value: unknown): value is null | undefined | '' { return value === null || value === undefined || value === ''; }

function normalizeReceiptPayload_(payload: TransactionPayload): TransactionPayload {
  const normalized = Object.assign({}, payload);
  const summary = Object.assign({}, payload.receiptSummary || {});
  (['receiptTaxSatang', 'roundingSatang', 'shippingFeeSatang', 'shippingDiscountSatang'] as const).forEach((key) => {
    if (blankReceiptValue_(summary[key])) summary[key] = 0;
  });
  if (blankReceiptValue_(summary.receiptDiscountSatang) && blankReceiptValue_(summary.orderDiscountSatang)) {
    summary.receiptDiscountSatang = 0;
  } else if (blankReceiptValue_(summary.orderDiscountSatang) && !blankReceiptValue_(summary.receiptDiscountSatang)) {
    summary.orderDiscountSatang = summary.receiptDiscountSatang;
  }
  if ((!summary.receiptTaxMode || summary.receiptTaxMode === 'unknown') && summary.receiptTaxSatang === 0) summary.receiptTaxMode = 'none';
  normalized.receiptSummary = summary;
  normalized.items = (payload.items || []).filter((source) => source.lineKind !== 'shipping').map((source) => {
    const item = Object.assign({}, source);
    item.quantity = blankReceiptValue_(item.quantity) ? 1 : Number(item.quantity);
    item.discountSatang = blankReceiptValue_(item.discountSatang) ? 0 : item.discountSatang;
    item.taxSatang = blankReceiptValue_(item.taxSatang) ? 0 : item.taxSatang;
    if ((!item.taxMode || item.taxMode === 'unknown') && item.taxSatang === 0) item.taxMode = 'none';
    if (blankReceiptValue_(item.baseAmountSatang) && Number.isSafeInteger(item.unitPriceSatang)) item.baseAmountSatang = (item.unitPriceSatang as number) * item.quantity;
    return item;
  });
  return normalized;
}

function prepareReceiptDetails_(payload: TransactionPayload): ReceiptDetail | null {
  if (!Array.isArray(payload.items)) return null;
  const inputSummary = payload.receiptSummary || {};
  const usesOrderContract = Object.prototype.hasOwnProperty.call(inputSummary, 'orderDiscountSatang') ||
    Object.prototype.hasOwnProperty.call(inputSummary, 'shippingFeeSatang') ||
    Object.prototype.hasOwnProperty.call(inputSummary, 'shippingDiscountSatang');
  payload = normalizeReceiptPayload_(payload);
  if (payload.inputMethod !== 'photo' || payload.items!.length === 0) {
    throw appError_('VALIDATION_ERROR', 'ข้อมูลรายการสินค้าไม่ถูกต้อง');
  }
  const categories = readAll_('categories');
  const activeBusinesses = new Set(readAll_('businesses').filter((business) => isTrue_(business.active)).map((business) => business.id));
  const items = payload.items!.map((item, index): CheckedReceiptLine => {
    const businessId = item.businessId || payload.businessId;
    const category = categories.find((candidate) => candidate.id === item.categoryId && candidate.businessId === businessId && candidate.type === payload.type && isTrue_(candidate.active));
    if (!String(item.name || '').trim() || !category || !activeBusinesses.has(businessId) || !Number.isFinite(item.quantity) || (item.quantity as number) <= 0 ||
        !Number.isSafeInteger(item.discountSatang) ||
        (['unitPriceSatang', 'baseAmountSatang'] as const).some((key) => !blankReceiptValue_(item[key]) && (!Number.isSafeInteger(item[key]) || (item[key] as number) < 0)) ||
        (['taxSatang', 'finalAmountSatang'] as const).some((key) => !Number.isSafeInteger(item[key]) || (item[key] as number) < 0) ||
        ['none', 'inclusive', 'exclusive'].indexOf(item.taxMode) < 0) {
      throw appError_('VALIDATION_ERROR', 'ข้อมูลรายการสินค้าไม่ถูกต้อง');
    }
    return {
      lineNo: index + 1, name: String(item.name).trim(), quantity: item.quantity === null ? '' : item.quantity,
      unitPriceSatang: item.unitPriceSatang === null ? '' : item.unitPriceSatang,
      baseAmountSatang: item.baseAmountSatang === null ? '' : item.baseAmountSatang,
      discountSatang: item.discountSatang === null ? '' : Math.abs(item.discountSatang as number),
      taxSatang: item.taxSatang === null ? '' : item.taxSatang, taxMode: item.taxMode as TaxMode,
      businessId: businessId, categoryId: item.categoryId, finalAmountSatang: item.finalAmountSatang as Satang,
      orderDiscountEligible: item.orderDiscountEligible !== false,
      shippingEligible: item.shippingEligible !== false,
      source: item.source === 'manual' ? 'manual' : 'ai'
    };
  });
  const summary = payload.receiptSummary || {};
  if (!Number.isSafeInteger(summary.roundingSatang) || !Number.isSafeInteger(summary.receiptTaxSatang) ||
      (summary.receiptTaxSatang as number) < 0 || ['none', 'inclusive', 'exclusive'].indexOf(summary.receiptTaxMode!) < 0) {
    throw appError_('VALIDATION_ERROR', 'ข้อมูลจำนวนเงินในใบเสร็จไม่ถูกต้อง');
  }
  if (summary.paymentTotalSatang !== Math.round(Number(payload.amount) * 100)) {
    throw appError_('VALIDATION_ERROR', 'ยอดชำระไม่ตรงกับจำนวนเงิน');
  }
  if (usesOrderContract) {
    if (summary.paymentStatus !== 'confirmed' || ['all_products', 'selected_products', 'none'].indexOf(summary.couponScope!) < 0) {
      throw appError_('VALIDATION_ERROR', 'กรุณายืนยันสถานะการชำระเงินและขอบเขตคูปอง');
    }
    let orderDiscount: Satang;
    try { orderDiscount = resolveOrderDiscountSatang_(summary); } catch (_error) {
      throw appError_('VALIDATION_ERROR', 'ข้อมูลส่วนลดคำสั่งซื้อขัดแย้งกัน');
    }
    summary.orderDiscountSatang = orderDiscount;
    summary.receiptDiscountSatang = orderDiscount;
    items.forEach((item) => {
      if (summary.couponScope === 'all_products') item.orderDiscountEligible = true;
      if (summary.couponScope === 'none') item.orderDiscountEligible = false;
    });
    const allocation = payload.shippingAllocation || {};
    summary.shippingCategoryByBusiness = allocation.categoryByBusiness || {};
    summary.zeroBasisShippingBusinessId = allocation.zeroBasisBusinessId || '';
    let orderCalculation: OrderAllocation;
    try { orderCalculation = calculateOrderAllocation_(summary, items); } catch (_error) {
      throw appError_('VALIDATION_ERROR', 'ข้อมูลค่าจัดส่งหรือส่วนลดไม่ถูกต้อง');
    }
    const categoryByBusiness: Record<string, string> = {};
    orderCalculation.rows.filter((row) => row.lineKind === 'shipping').forEach((row) => {
      const category = categories.find((candidate) => candidate.id === row.categoryId &&
        candidate.businessId === row.businessId && candidate.type === payload.type && isTrue_(candidate.active));
      if (!category || !activeBusinesses.has(row.businessId)) throw appError_('VALIDATION_ERROR', 'หมวดหมู่ค่าจัดส่งไม่ถูกต้อง');
      categoryByBusiness[row.businessId] = row.categoryId;
    });
    if (orderCalculation.differenceSatang !== 0) {
      throw appError_('RECONCILIATION_REQUIRED', 'ยอดรวมไม่ตรงกัน กรุณาตรวจสอบและยืนยัน');
    }
    return { summary: summary as CheckedReceiptSummary, calculation: orderCalculation, items: orderCalculation.rows,
      shippingAllocation: { version: 1, categoryByBusiness: categoryByBusiness,
        zeroBasisBusinessId: summary.zeroBasisShippingBusinessId! } };
  }
  if (!Number.isSafeInteger(summary.receiptDiscountSatang)) {
    throw appError_('VALIDATION_ERROR', 'ข้อมูลจำนวนเงินในใบเสร็จไม่ถูกต้อง');
  }
  const calculation = calculateReceipt_(summary, items);
  if (calculation.reconciliationStatus === 'incomplete') {
    throw appError_('VALIDATION_ERROR', 'ข้อมูลใบเสร็จยังไม่ครบ กรุณาตรวจสอบ');
  }
  if (calculation.reconciliationStatus === 'mismatch' && payload.confirmMismatch !== true) {
    throw appError_('RECONCILIATION_REQUIRED', 'ยอดรวมไม่ตรงกัน กรุณาตรวจสอบและยืนยัน');
  }
  return { summary: summary as CheckedReceiptSummary, calculation: calculation, items: allocateReceiptAmounts_(items, summary.paymentTotalSatang as Satang) };
}

function replaceReceiptItems_(transactionId: string, detail: ReceiptDetail, now: string): void {
  updateRows_('receipt_items', readAll_('receipt_items').filter((item) => item.transactionId === transactionId && item.status === 'active')
    .map((item) => ({ id: item.id, patch: { status: 'deleted' as const, updatedAt: now } })));
  appendRows_('receipt_items', detail.items.map((item) => Object.assign({}, item, {
    id: Utilities.getUuid(), transactionId: transactionId, status: 'active' as const, createdAt: now, updatedAt: now
  })));
}

function receiptTransactionFields_(detail: ReceiptDetail): RowPatch<TransactionRow> {
  return {
    hasLineItems: true,
    itemSubtotalSatang: detail.calculation.itemSubtotalSatang,
    receiptDiscountSatang: Math.abs(detail.summary.receiptDiscountSatang),
    receiptTaxSatang: detail.summary.receiptTaxSatang,
    receiptTaxMode: detail.summary.receiptTaxMode,
    roundingSatang: detail.summary.roundingSatang,
    calculatedTotalSatang: detail.calculation.calculatedTotalSatang,
    paymentTotalSatang: detail.summary.paymentTotalSatang,
    differenceSatang: detail.calculation.differenceSatang,
    reconciliationStatus: detail.calculation.reconciliationStatus
  };
}

function committedReceiptIds_(receipts?: ReceiptRow[]): Record<string, boolean> {
  return (receipts || readAll_('receipts')).filter((receipt) => receipt.status === 'active' && receipt.commitState === 'committed')
    .reduce((result: Record<string, boolean>, receipt) => { result[receipt.id] = true; return result; }, {});
}

function transactionIsCommitted_(transaction: TransactionRow, committedReceipts: Record<string, boolean>): boolean {
  return (transaction.commitState === '' || transaction.commitState === 'committed') &&
    (!transaction.receiptId || committedReceipts[transaction.receiptId]);
}

function receiptParentFields_(payload: TransactionPayload, detail: ReceiptDetail, receipt: { id: string; fileId: string; url: string }, user: { email: string }, now: string): ReceiptRow {
  return {
    id: receipt.id, requestId: payload.requestId, date: payload.date, vendor: String(payload.vendor || '').trim(),
    paymentMethod: payload.paymentMethod || '', receiptFileId: receipt.fileId, receiptUrl: receipt.url,
    itemSubtotalSatang: detail.calculation.itemSubtotalSatang,
    receiptDiscountSatang: Math.abs(detail.summary.receiptDiscountSatang), receiptTaxSatang: detail.summary.receiptTaxSatang,
    receiptTaxMode: detail.summary.receiptTaxMode, roundingSatang: detail.summary.roundingSatang,
    calculatedTotalSatang: detail.calculation.calculatedTotalSatang, paymentTotalSatang: detail.summary.paymentTotalSatang,
    differenceSatang: detail.calculation.differenceSatang, reconciliationStatus: detail.calculation.reconciliationStatus,
    shippingFeeSatang: detail.summary.shippingFeeSatang || 0,
    shippingDiscountSatang: detail.summary.shippingDiscountSatang || 0,
    couponScope: detail.summary.couponScope || '', paymentStatus: detail.summary.paymentStatus || '',
    receiptTaxScope: detail.summary.receiptTaxScope || '',
    shippingAllocationJson: detail.shippingAllocation ? JSON.stringify(detail.shippingAllocation) : '',
    createdBy: user.email, createdAt: now, updatedAt: now, status: 'active', commitState: 'pending'
  };
}

function requireOrderReceiptSchema_(detail: ReceiptDetail): void {
  if (!detail.shippingAllocation) return;
  const required: Record<string, string[]> = {
    receipts: ['shipping_fee_satang', 'shipping_discount_satang', 'coupon_scope', 'payment_status', 'receipt_tax_scope', 'shipping_allocation_json'],
    receipt_items: ['line_kind', 'order_discount_eligible', 'order_discount_allocated_satang', 'shipping_eligible']
  };
  Object.keys(required).forEach((sheetName) => {
    const headers = getSheetHeaders_(sheetName).headers;
    if (required[sheetName].some((header) => headers.indexOf(header) < 0)) {
      throw appError_('SCHEMA_UPDATE_REQUIRED', 'ต้องอัปเดตโครงสร้างข้อมูลก่อนบันทึก กรุณาติดต่อเจ้าของ');
    }
  });
}

function receiptChildFields_(payload: TransactionPayload, detail: ReceiptDetail, parent: Pick<ReceiptRow, 'id' | 'receiptFileId' | 'receiptUrl'>, businessId: string, items: AllocatedReceiptLine[], createdBy: string, now: string): RowPatch<TransactionRow> {
  const amountSatang = items.reduce((sum, item) => sum + item.allocatedAmountSatang, 0);
  return Object.assign({
    businessId: businessId, type: payload.type, date: payload.date, amount: amountSatang / 100,
    categoryId: items[0].categoryId, vendor: String(payload.vendor || '').trim(), note: String(payload.note || '').trim(),
    paymentMethod: payload.paymentMethod || '', inputMethod: 'photo', receiptFileId: parent.receiptFileId,
    receiptUrl: parent.receiptUrl, createdBy: createdBy, updatedAt: now,
    aiConfidence: payload.aiConfidence === undefined ? '' : Number(payload.aiConfidence), aiModel: String(payload.aiModel || ''),
    // installmentMonths is cleared so a resumed receipt is split again from its full amounts.
    status: 'active', requestId: payload.requestId, commitState: 'pending', hasLineItems: true, receiptId: parent.id, installmentMonths: ''
  }, receiptTransactionFields_(detail), { paymentTotalSatang: amountSatang });
}

// Adds a receipt to an existing transaction without one, keeping its id, createdAt and createdBy.
// The existing row is written last, so any earlier failure leaves it untouched; partial writes are then marked deleted and the image trashed.
function attachReceiptToTransaction_(current: TransactionRow, payload: TransactionPayload, detail: ReceiptDetail): SavedReceipt & { updatedAt: string } {
  requireOrderReceiptSchema_(detail);
  const now = Utilities.formatDate(new Date(), appTimezone_(), "yyyy-MM-dd'T'HH:mm:ssXXX");
  const receiptId = Utilities.getUuid();
  const groups = detail.items.reduce((result: Record<string, AllocatedReceiptLine[]>, item) => {
    (result[item.businessId] || (result[item.businessId] = [])).push(item);
    return result;
  }, {});
  const businessIds = Object.keys(groups);
  const keptBusinessId = groups[current.businessId] ? current.businessId : businessIds[0];
  const ids = businessIds.reduce((result: Record<string, string>, businessId) => { result[businessId] = businessId === keptBusinessId ? current.id : Utilities.getUuid(); return result; }, {});
  const written: { image: SavedReceiptImages | null; parent: boolean; children: string[]; items: string[]; retired: { id: string; updatedAt: string }[] } = { image: null, parent: false, children: [], items: [], retired: [] };
  try {
    markSaveStage_('before_images');
    written.image = saveReceiptImages_(payload, receiptId);
    markSaveStage_('images');
    const parent = receiptParentFields_(payload, detail, { id: receiptId, fileId: written.image.fileId, url: written.image.url }, { email: current.createdBy }, now);
    appendRow_('receipts', parent);
    written.parent = true;
    businessIds.filter((businessId) => businessId !== keptBusinessId).forEach((businessId) => {
      appendRow_('transactions', Object.assign({ id: ids[businessId], createdAt: now }, receiptChildFields_(payload, detail, parent, businessId, groups[businessId], current.createdBy, now)));
      written.children.push(ids[businessId]);
    });
    // Written in one call; the ids are kept for the cleanup only once the rows exist.
    const itemRows = appendRows_('receipt_items', detail.items.map((item) => Object.assign({}, item, { id: Utilities.getUuid(), transactionId: ids[item.businessId], receiptId: receiptId, status: 'active' as const, createdAt: now, updatedAt: now })));
    itemRows.forEach((row) => written.items.push(row.id));
    written.children.forEach((id) => updateRow_('transactions', id, { commitState: 'committed', updatedAt: now }));
    updateRow_('receipts', receiptId, { commitState: 'committed', updatedAt: now });
    // Items saved on this transaction before it had a receipt are replaced by the receipt's items.
    readAll_('receipt_items').filter((item) => item.transactionId === current.id && item.status === 'active' && written.items.indexOf(item.id) < 0).forEach((item) => {
      updateRow_('receipt_items', item.id, { status: 'deleted', updatedAt: now });
      written.retired.push({ id: item.id, updatedAt: item.updatedAt });
    });
    updateRow_('transactions', current.id, Object.assign(receiptChildFields_(payload, detail, parent, keptBusinessId, groups[keptBusinessId], current.createdBy, now), { commitState: 'committed' }));
  } catch (error) {
    try {
      written.retired.forEach((item) => updateRow_('receipt_items', item.id, { status: 'active', updatedAt: item.updatedAt }));
      written.items.forEach((id) => updateRow_('receipt_items', id, { status: 'deleted', updatedAt: now }));
      written.children.forEach((id) => updateRow_('transactions', id, { status: 'deleted', updatedAt: now }));
      if (written.parent) updateRow_('receipts', receiptId, { status: 'deleted', updatedAt: now });
    } catch (cleanupError) {
      console.error('Receipt attach cleanup failed');
    }
    if (written.image && written.image.file) written.image.file.setTrashed(true);
    throw error;
  }
  return { id: current.id, receiptId: receiptId, transactionIds: businessIds.map((businessId) => ids[businessId]), updatedAt: now };
}

// deferCommit leaves the receipt pending so the caller can commit it after further writes.
function createDetailedReceipt_(payload: TransactionPayload, detail: ReceiptDetail, user: AppUser, replaceCommitted: boolean, deferCommit: boolean, receiptFiles?: { fileId: string; url: string; written: boolean } | null): SavedReceipt {
  requireOrderReceiptSchema_(detail);
  let parent: ReceiptRow | undefined = readAll_('receipts').find((receipt) => receipt.requestId === payload.requestId);
  if (parent && user.role !== 'owner' && parent.createdBy !== user.email) throw appError_('UNAUTHORIZED', 'ไม่มีสิทธิ์เข้าใช้งาน');
  if (parent && parent.status !== 'active') throw appError_('CONFLICT', 'รายการนี้ถูกลบแล้ว กรุณาเริ่มรายการใหม่');
  if (parent && parent.commitState === 'committed' && !replaceCommitted) {
    const ids = readAll_('transactions').filter((row) => row.receiptId === parent!.id && row.status === 'active').map((row) => row.id);
    return { id: ids[0], receiptId: parent.id, transactionIds: ids };
  }
  const now = Utilities.formatDate(new Date(), appTimezone_(), "yyyy-MM-dd'T'HH:mm:ssXXX");
  let savedImage: SavedReceiptImages | null = null;
  if (!parent) {
    const receiptId = Utilities.getUuid();
    try {
      markSaveStage_('before_images');
      savedImage = saveReceiptImages_(payload, receiptId);
      markSaveStage_('images');
      // The row as written is used as it is: reading the sheet again only to get it back took about 1 s.
      parent = appendRow_('receipts', receiptParentFields_(payload, detail, { id: receiptId, fileId: savedImage.fileId, url: savedImage.url }, user, now));
    } catch (error) {
      if (savedImage && savedImage.file) savedImage.file.setTrashed(true);
      throw error;
    }
  } else {
    // An edit that adds or removes images passes the new ordered lists in receiptFiles (never taken from the request).
    if (receiptFiles) parent = Object.assign({}, parent, { receiptFileId: receiptFiles.fileId, receiptUrl: receiptFiles.url });
    updateRow_('receipts', parent.id, Object.assign(receiptParentFields_(payload, detail, { id: parent.id, fileId: parent.receiptFileId, url: parent.receiptUrl }, user, parent.createdAt || now), { createdBy: parent.createdBy, updatedAt: parent.updatedAt }));
    if (receiptFiles) receiptFiles.written = true;
  }
  const groups = detail.items.reduce((result: Record<string, AllocatedReceiptLine[]>, item) => {
    (result[item.businessId] || (result[item.businessId] = [])).push(item);
    return result;
  }, {});
  const existingChildren = readAll_('transactions').filter((row) => row.receiptId === parent.id);
  const transactionIds: string[] = [];
  Object.keys(groups).forEach((businessId) => {
    const items = groups[businessId];
    let child: Pick<TransactionRow, 'id'> & Partial<TransactionRow> | undefined = existingChildren.find((row) => row.businessId === businessId);
    const fields = receiptChildFields_(payload, detail, parent, businessId, items, child ? child.createdBy! : parent.createdBy, now);
    if (child) updateRow_('transactions', child.id, fields);
    else {
      child = { id: Utilities.getUuid() };
      appendRow_('transactions', Object.assign({ id: child.id, createdAt: parent.createdAt || now }, fields));
    }
    transactionIds.push(child.id);
  });
  existingChildren.filter((row) => !groups[row.businessId]).forEach((row) => updateRow_('transactions', row.id, { status: 'deleted', updatedAt: now }));
  // The line rows are read once and written together: one read and write per line took about 1 s each.
  updateRows_('receipt_items', readAll_('receipt_items').filter((item) => item.receiptId === parent.id && item.status === 'active')
    .map((item) => ({ id: item.id, patch: { status: 'deleted' as const, updatedAt: now } })));
  appendRows_('receipt_items', detail.items.map((item) => {
    const childId = transactionIds[Object.keys(groups).indexOf(item.businessId)];
    return Object.assign({}, item, { id: Utilities.getUuid(), transactionId: childId, receiptId: parent.id, status: 'active' as const, createdAt: now, updatedAt: now });
  }));
  transactionIds.forEach((id) => updateRow_('transactions', id, { commitState: 'committed', updatedAt: now }));
  markSaveStage_('rows');
  if (!deferCommit) updateRow_('receipts', parent.id, { commitState: 'committed', updatedAt: now });
  return { id: transactionIds[0], receiptId: parent.id, transactionIds: transactionIds };
}

function addDaysToDateString_(dateString: string, days: number): string {
  const parts = dateString.split('-').map(Number);
  const date = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + days));
  return [date.getUTCFullYear(), String(date.getUTCMonth() + 1).padStart(2, '0'), String(date.getUTCDate()).padStart(2, '0')].join('-');
}

// Installment dates keep the first date's day, clamped to the last day of shorter months.
function addMonthsToDateString_(dateString: string, months: number): string {
  const parts = dateString.split('-').map(Number);
  const first = new Date(Date.UTC(parts[0], parts[1] - 1 + months, 1));
  const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return [first.getUTCFullYear(), String(first.getUTCMonth() + 1).padStart(2, '0'), String(Math.min(parts[2], lastDay)).padStart(2, '0')].join('-');
}

// Callers rely on the integer only after validateTransactionPayload_ has checked it (2-36).
function hasInstallments_<T extends { installmentMonths?: unknown }>(payload: T): payload is T & { installmentMonths: number } {
  return payload.installmentMonths !== undefined && payload.installmentMonths !== null && payload.installmentMonths !== '';
}

function formatInstallmentAmount_(value: number): string {
  return new Intl.NumberFormat('en-US', { minimumFractionDigits: Number.isInteger(value) ? 0 : 2, maximumFractionDigits: 2 }).format(value);
}

// Turns each saved transaction into the first of monthly installments and appends the rest as independent transactions.
// The remainder goes to the last installment so the parts add up to the original amount.
// A row that is already an installment is skipped, so a retried request only finishes the rows that are missing.
// Copies left by an earlier failed attempt are removed first. Copies are written pending and committed last; on failure
// they are marked deleted and the first rows get their original amount and note back.
function splitIntoInstallments_(transactionIds: string[], months: number, userNote: unknown): string {
  const unit = appGeneralSettings_().currencyFormat.decimals ? 100 : 1;
  const now = Utilities.formatDate(new Date(), appTimezone_(), "yyyy-MM-dd'T'HH:mm:ssXXX");
  const suffix = String(userNote || '').trim();
  const firsts: { row: TransactionRow; amount: number; note: string }[] = [];
  const copies: string[] = [];
  const updated: TransactionRow[] = [];
  try {
    const rows = readAll_('transactions');
    transactionIds.forEach((id) => {
      const row = rows.find((candidate) => candidate.id === id);
      // The id was written earlier in this request; a row that cannot be read back is a sheet conflict. The catch below
      // undoes what was written so far.
      if (!row) {
        console.error('Installment source row not found: ' + id);
        throw appError_('CONFLICT', 'ข้อมูลมีการเปลี่ยนแปลง กรุณาโหลดใหม่');
      }
      if (isInstallment_(row)) return;
      rows.filter((candidate) => candidate.id !== id && candidate.requestId === row.requestId && candidate.businessId === row.businessId &&
        !candidate.receiptId && isInstallment_(candidate) && candidate.status === 'active')
        .forEach((stale) => updateRow_('transactions', stale.id, { status: 'deleted', updatedAt: now }));
      const total = Math.round(Number(row.amount) * unit);
      const share = Math.floor(total / months);
      if (share <= 0) throw appError_('VALIDATION_ERROR', 'จำนวนเงินน้อยเกินไปสำหรับการผ่อนชำระ');
      let paid = 0;
      for (let index = 0; index < months; index += 1) {
        const amount = index === months - 1 ? total - share * (months - 1) : share;
        paid += amount;
        const note = [String(index + 1).padStart(2, '0') + '/' + String(months).padStart(2, '0') + ' ผ่อนจ่าย' + months + 'เดือน ' +
          formatInstallmentAmount_(paid / unit) + '/' + formatInstallmentAmount_(total / unit), suffix].filter(Boolean).join(' ');
        if (index === 0) {
          firsts.push({ row: row, amount: amount / unit, note: note });
          continue;
        }
        const copyId = Utilities.getUuid();
        appendRow_('transactions', {
          id: copyId, businessId: row.businessId, type: row.type, date: addMonthsToDateString_(row.date, index), amount: amount / unit,
          categoryId: row.categoryId, vendor: row.vendor, note: note, paymentMethod: row.paymentMethod, inputMethod: 'manual',
          receiptFileId: '', receiptUrl: '', createdBy: row.createdBy, createdAt: now, updatedAt: now, aiConfidence: '', aiModel: '',
          status: 'active', requestId: row.requestId, commitState: 'pending', hasLineItems: false, installmentMonths: months
        });
        copies.push(copyId);
      }
    });
    firsts.forEach((first) => {
      updateRow_('transactions', first.row.id, { amount: first.amount, note: first.note, updatedAt: now, installmentMonths: months });
      updated.push(first.row);
    });
    copies.forEach((id) => updateRow_('transactions', id, { commitState: 'committed', updatedAt: now }));
  } catch (error) {
    try {
      copies.forEach((id) => updateRow_('transactions', id, { status: 'deleted', updatedAt: now }));
      updated.forEach((row) => updateRow_('transactions', row.id, { amount: row.amount, note: row.note, updatedAt: row.updatedAt, installmentMonths: '' }));
    } catch (cleanupError) {
      console.error('Installment cleanup failed');
    }
    throw error;
  }
  return now;
}

function isInstallment_(transaction: { installmentMonths?: unknown }): boolean {
  return Number(transaction.installmentMonths) > 0;
}

// keptDate: an installment row's saved date, which may be in the future and stays valid while unchanged.
function validateTransactionPayload_(payload: TransactionPayload, keptDate?: string): void {
  if (!payload || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(payload.requestId || ''))) {
    throw appError_('VALIDATION_ERROR', 'คำขอบันทึกไม่ถูกต้อง');
  }
  if (['income', 'expense'].indexOf(payload.type) === -1) throw appError_('VALIDATION_ERROR', 'ประเภทไม่ถูกต้อง');
  const today = Utilities.formatDate(new Date(), appTimezone_(), 'yyyy-MM-dd');
  if (!isValidDateString_(payload.date) || (payload.date > addDaysToDateString_(today, 1) && payload.date !== keptDate)) throw appError_('VALIDATION_ERROR', 'วันที่ไม่ถูกต้อง');
  const amount = Number(payload.amount);
  const decimals = appGeneralSettings_().currencyFormat.decimals;
  if (!(decimals ? /^\d+(?:\.\d{1,2})?$/ : /^\d+$/).test(String(payload.amount).trim()) || !Number.isFinite(amount) || amount <= 0 || amount >= 1000000000) {
    throw appError_('VALIDATION_ERROR', 'จำนวนเงินไม่ถูกต้อง');
  }
  const business = readAll_('businesses').find((item) => item.id === payload.businessId && isTrue_(item.active));
  if (!business || payload.businessId === 'ALL') throw appError_('VALIDATION_ERROR', 'ไม่พบบัญชีนี้');
  const category = readAll_('categories').find((item) => item.id === payload.categoryId && item.businessId === payload.businessId && item.type === payload.type && isTrue_(item.active));
  if (!category) throw appError_('VALIDATION_ERROR', 'หมวดหมู่ไม่ถูกต้อง');
  if (['manual', 'photo'].indexOf(payload.inputMethod) === -1) throw appError_('VALIDATION_ERROR', 'ข้อมูลไม่ถูกต้อง');
  if (payload.inputMethod === 'photo' && !receiptImagesValid_(receiptPayloadImages_(payload), 15 * 1024 * 1024)) throw appError_('VALIDATION_ERROR', 'ไฟล์รูปไม่ถูกต้อง');
  if (payload.inputMethod === 'manual' && (payload.image || payload.images)) throw appError_('VALIDATION_ERROR', 'ข้อมูลไม่ถูกต้อง');
  if (payload.paymentMethod && ['cash', 'transfer', 'card', 'other'].indexOf(payload.paymentMethod) === -1) {
    throw appError_('VALIDATION_ERROR', 'ข้อมูลไม่ถูกต้อง');
  }
  if (hasInstallments_(payload) && (!Number.isInteger(payload.installmentMonths) || payload.installmentMonths < 2 || payload.installmentMonths > 36 ||
      payload.type !== 'expense' || payload.paymentMethod !== 'card')) {
    throw appError_('VALIDATION_ERROR', 'จำนวนเดือนผ่อนชำระไม่ถูกต้อง');
  }
}

// Stage times of the save that is running, logged as one line to measure it later. No ids, names or amounts are logged.
let saveTiming_: { fn: string; start: number; last: number; stages: Record<string, number> } | null = null;

function markSaveStage_(stage: string): void {
  if (!saveTiming_) return;
  const now = Date.now();
  saveTiming_.stages[stage] = (saveTiming_.stages[stage] || 0) + now - saveTiming_.last;
  saveTiming_.last = now;
}

function withSaveTiming_<T>(fn: string, operation: () => T): T {
  const start = Date.now();
  saveTiming_ = { fn: fn, start: start, last: start, stages: {} };
  try { return operation(); } finally {
    markSaveStage_('rest');
    const timing = saveTiming_;
    saveTiming_ = null;
    // Logging never changes the result of the save.
    try { console.log(JSON.stringify({ event: 'save_timing', fn: timing!.fn, totalMs: Date.now() - timing!.start, stages: timing!.stages })); } catch (error) { /* no log */ }
  }
}

// The sheets a save reads inside the lock, read there in one batchGet: the masters for the line checks, the request id
// lookups and the rows a receipt edit replaces. A save without line items reads only what it uses.
function saveSheetsInLock_(withItems: boolean): SheetName[] {
  return withItems ? ['settings', 'businesses', 'categories', 'receipts', 'transactions', 'receipt_items'] : ['settings', 'transactions'];
}

function createTransaction(payload: TransactionPayload): ApiResponse<SavedTransaction> {
  return apiCall_(function () { return withSaveTiming_('createTransaction', function () {
    // One batchGet for the identity and the payload checks before the lock, as reading them one by one took 4-5 s.
    return withBatchReads_(['users', 'settings', 'businesses', 'categories'], function () {
    const user = requireUser_();
    validateTransactionPayload_(payload);
    markSaveStage_('checks');
    const lock = LockService.getScriptLock();
    lock.waitLock(30000);
    markSaveStage_('lock_wait');
    try {
      const savingsGoal = payload.savingsGoalId ? requireSavingsGoalFor_(payload.savingsGoalId, payload) : null;
      const saved = withBatchReads_(saveSheetsInLock_(Array.isArray(payload && payload.items)), function (): SavedTransaction {
      markSaveStage_('read_in_lock');
      const detail = prepareReceiptDetails_(payload);
      if (detail) {
        // With installments the receipt stays pending, so nothing is listed until every installment is written;
        // a retry resumes the pending receipt or, once committed, only finishes rows that are not split yet.
        const created = createDetailedReceipt_(payload, detail, user, false, hasInstallments_(payload));
        if (hasInstallments_(payload)) {
          splitIntoInstallments_(created.transactionIds, payload.installmentMonths, payload.note);
          updateRow_('receipts', created.receiptId, { commitState: 'committed' });
        }
        return created;
      }
      const existing = readAll_('transactions').find((transaction) => transaction.requestId === payload.requestId);
      if (existing && user.role !== 'owner' && existing.createdBy !== user.email) throw appError_('UNAUTHORIZED', 'ไม่มีสิทธิ์เข้าใช้งาน');
      if (existing && existing.status !== 'active') throw appError_('CONFLICT', 'รายการนี้ถูกลบแล้ว กรุณาเริ่มรายการใหม่');
      if (existing && (existing.commitState === '' || existing.commitState === 'committed')) {
        // Finishes installments of a row committed before this rule (no-op when they are complete).
        if (hasInstallments_(payload) && !existing.receiptId) splitIntoInstallments_([existing.id], payload.installmentMonths, payload.note);
        return { id: existing.id };
      }
      const id = existing ? existing.id : Utilities.getUuid();
      const now = Utilities.formatDate(new Date(), appTimezone_(), "yyyy-MM-dd'T'HH:mm:ssXXX");
      let receipt: SavedReceiptImages | null = null;
      if (!existing) {
        try {
          markSaveStage_('before_images');
          if (payload.inputMethod === 'photo') receipt = saveReceiptImages_(payload, id);
          markSaveStage_('images');
        appendRow_('transactions', {
        id: id,
        businessId: payload.businessId,
        type: payload.type,
        date: payload.date,
        amount: Number(payload.amount),
        categoryId: payload.categoryId,
        vendor: String(payload.vendor || '').trim(),
        note: String(payload.note || '').trim(),
        paymentMethod: payload.paymentMethod || '',
        inputMethod: payload.inputMethod,
        receiptFileId: receipt ? receipt.fileId : '',
        receiptUrl: receipt ? receipt.url : '',
        createdBy: user.email,
        createdAt: now,
        updatedAt: now,
        aiConfidence: payload.inputMethod === 'photo' && payload.aiConfidence !== undefined ? Number(payload.aiConfidence) : '',
        aiModel: payload.inputMethod === 'photo' ? String(payload.aiModel || '') : '',
        status: 'active',
        requestId: payload.requestId,
        // With installments the row stays pending (not listed) until every installment is written.
        commitState: hasInstallments_(payload) ? 'pending' : 'committed',
        hasLineItems: false
        });
        } catch (error) {
          if (receipt && receipt.file) receipt.file.setTrashed(true);
          throw error;
        }
      } else if (hasInstallments_(payload)) {
        // A retry after a failed split starts again from the amount and note the request asked for.
        updateRow_('transactions', id, { amount: Number(payload.amount), note: String(payload.note || '').trim(), installmentMonths: '' });
      }
      if (hasInstallments_(payload)) {
        splitIntoInstallments_([id], payload.installmentMonths, payload.note);
        updateRow_('transactions', id, { commitState: 'committed' });
      }
      return { id: id };
      });
      if (savingsGoal) {
        syncSavingsSpend_([], saved.transactionIds || [saved.id], savingsGoal);
        markSaveStage_('savings');
      }
      return saved;
    } finally {
      lock.releaseLock();
    }
    });
  }); });
}

// Checks an edit of a saved receipt's images: keep lists file ids already on the receipt (in the order to show them),
// add holds new images saved after them. Removed images stay in Drive, as images of deleted records do. Removing every
// image is allowed: the receipt keeps its lines without a picture.
function receiptImageEdit_(parent: ReceiptRow, edit: ReceiptImagesEdit | undefined): { keep: { fileId: string; url: string }[]; add: ReceiptImage[] } {
  const ids = receiptListValues_(parent.receiptFileId);
  const urls = receiptListValues_(parent.receiptUrl);
  const keep = Array.isArray(edit && edit.keep) ? edit!.keep : null;
  const add = Array.isArray(edit && edit.add) ? edit!.add : null;
  if (!keep || !add || keep.some((id, index) => ids.indexOf(id) < 0 || keep.indexOf(id) !== index) ||
      (add.length && !receiptImagesValid_(add, 15 * 1024 * 1024)) || keep.length + add.length > RECEIPT_MAX_IMAGES) {
    throw appError_('VALIDATION_ERROR', 'ไฟล์รูปไม่ถูกต้อง');
  }
  return { keep: keep.map((id) => ({ fileId: id, url: urls.length === ids.length ? urls[ids.indexOf(id)] : 'https://drive.google.com/file/d/' + id + '/view' })), add: add };
}

function requireCommittedTransaction_(transaction: TransactionRow | null): ReceiptRow | null {
  const parent = transaction && transaction.receiptId ? findById_('receipts', transaction.receiptId) : null;
  if (!transaction || transaction.status !== 'active' ||
      (transaction.commitState !== '' && transaction.commitState !== 'committed') ||
      (transaction.receiptId && (!parent || parent.status !== 'active' || parent.commitState !== 'committed'))) {
    throw appError_('NOT_FOUND', 'ไม่พบรายการนี้');
  }
  return parent;
}

function getTransactionDetail(id: string): ApiResponse<TransactionDetail> {
  return apiCall_(function () {
    const user = requireUser_();
    // A missing row is rejected by requireCommittedTransaction_ before it is used.
    const transaction = findById_('transactions', id)!;
    const receipt = requireCommittedTransaction_(transaction);
    if (user.role !== 'owner' && transaction.createdBy !== user.email) throw appError_('UNAUTHORIZED', 'ไม่มีสิทธิ์เข้าใช้งาน');
    const transactionIds = receipt ? readAll_('transactions').filter((row) => row.receiptId === receipt.id && row.status === 'active').map((row) => row.id) : [id];
    return {
      transaction: transaction,
      receipt: receipt,
      transactions: receipt ? readAll_('transactions').filter((row) => transactionIds.indexOf(row.id) >= 0) : [transaction],
      items: readAll_('receipt_items').filter((item) => transactionIds.indexOf(item.transactionId) >= 0 && item.status === 'active')
        .sort((left, right) => Number(left.lineNo) - Number(right.lineNo))
    };
  });
}

function updateTransaction(id: string, patch: TransactionPatch): ApiResponse<SavedTransaction> {
  return apiCall_(function () { return withSaveTiming_('updateTransaction', function () {
    const user = requireUser_();
    patch = patch || {} as TransactionPatch;
    const allowed = ['businessId', 'type', 'date', 'amount', 'categoryId', 'vendor', 'note', 'paymentMethod', 'receiptSummary', 'shippingAllocation', 'items', 'confirmMismatch', 'installmentMonths', 'savingsGoalId'];
    // ใช้เงินออม (docs/25 25.14.3): an edit that sends savingsGoalId makes the expense's withdrawal for that goal ('' removes it);
    // without it the withdrawal keeps its goal and follows the amount and date.
    const relinks = Object.prototype.hasOwnProperty.call(patch, 'savingsGoalId');
    let savingsGoal: SavingsRow | null = null;
    const keys = Object.keys(patch).filter((key) => key !== 'expectedUpdatedAt');
    if (patch.image || patch.images) allowed.push('image', 'images', 'aiConfidence', 'aiModel');
    if (patch.receiptImages) allowed.push('receiptImages');
    if (!patch.expectedUpdatedAt || keys.some((key) => allowed.indexOf(key) === -1)) {
      throw appError_('VALIDATION_ERROR', 'ข้อมูลไม่ถูกต้อง');
    }
    markSaveStage_('checks');
    const lock = LockService.getScriptLock();
    lock.waitLock(30000);
    markSaveStage_('lock_wait');
    try {
      // A receipt edit may make its rows again: the withdrawal is found by the rows from before the save too.
      const before = savingsSheetExists_() ? readAll_('transactions') : [];
      const spendIds = expenseGroupIds_(before, id);
      const spendTotal = before.filter((item) => spendIds.indexOf(item.id) >= 0 && item.status === 'active').reduce((sum, item) => sum + toSatang_(item.amount), 0);
      const saved = withBatchReads_(saveSheetsInLock_(true), function (): SavedTransaction {
      markSaveStage_('read_in_lock');
      // A missing row is rejected by requireCommittedTransaction_ (or has no pending parent to resume) before it is used.
      const current = findById_('transactions', id)!;
      const pendingParent = current && current.receiptId ? findById_('receipts', current.receiptId) : null;
      const completeReplacement = ['businessId', 'type', 'date', 'amount', 'categoryId', 'vendor', 'note', 'paymentMethod', 'receiptSummary', 'items'].every((key) => Object.prototype.hasOwnProperty.call(patch, key)) && Array.isArray(patch.items) && patch.items.length > 0;
      const resuming = pendingParent && pendingParent.status === 'active' && pendingParent.commitState === 'pending' && completeReplacement;
      const parent = resuming ? pendingParent : requireCommittedTransaction_(current);
      if (user.role !== 'owner' && current.createdBy !== user.email) throw appError_('UNAUTHORIZED', 'ไม่มีสิทธิ์เข้าใช้งาน');
      if (parent && user.role !== 'owner' && parent.createdBy !== user.email) throw appError_('UNAUTHORIZED', 'ไม่มีสิทธิ์เข้าใช้งาน');
      // An installment row is edited on its own, never through its receipt, so it keeps its own version.
      if (parent && !isInstallment_(current)) current.updatedAt = parent.updatedAt;
      if (current.updatedAt !== patch.expectedUpdatedAt) throw appError_('CONFLICT', 'ข้อมูลมีการเปลี่ยนแปลง กรุณาโหลดใหม่');
      if (isInstallment_(current) && hasInstallments_(patch)) throw appError_('VALIDATION_ERROR', 'รายการนี้แบ่งผ่อนชำระแล้ว');
      if (relinks && patch.savingsGoalId) {
        savingsGoal = requireSavingsGoalFor_(patch.savingsGoalId, Object.assign({}, current, patch, { installmentMonths: isInstallment_(current) ? current.installmentMonths : patch.installmentMonths }));
      }
      // Receipts of installment rows are read-only, so a split amount is never recalculated from the line items.
      if (isInstallment_(current) && (patch.image || patch.images || patch.receiptImages || Array.isArray(patch.items))) {
        throw appError_('VALIDATION_ERROR', 'รายการผ่อนชำระนี้แก้ไขใบเสร็จไม่ได้');
      }
      if (patch.image || patch.images) {
        if (parent || current.receiptId || current.receiptUrl) throw appError_('VALIDATION_ERROR', 'ข้อมูลไม่ถูกต้อง');
        const photo = Object.assign({}, current, patch, { requestId: current.requestId, inputMethod: 'photo', installmentMonths: patch.installmentMonths });
        validateTransactionPayload_(photo, isInstallment_(current) ? current.date : undefined);
        const photoDetail = prepareReceiptDetails_(photo);
        if (!photoDetail) throw appError_('VALIDATION_ERROR', 'กรุณาส่งรายการสินค้าในใบเสร็จให้ครบ');
        const attached = attachReceiptToTransaction_(current, photo, photoDetail);
        if (hasInstallments_(photo)) attached.updatedAt = splitIntoInstallments_(attached.transactionIds, photo.installmentMonths, photo.note);
        return attached;
      }
      const merged = Object.assign({}, current, patch, { requestId: current.requestId, inputMethod: 'manual', installmentMonths: patch.installmentMonths });
      validateTransactionPayload_(merged, isInstallment_(current) ? current.date : undefined);
      const detail = Array.isArray(patch.items) ? prepareReceiptDetails_(Object.assign({}, merged, { inputMethod: 'photo' })) : null;
      if (parent && !detail && !isInstallment_(current)) throw appError_('VALIDATION_ERROR', 'กรุณาส่งรายการสินค้าในใบเสร็จให้ครบ');
      if (patch.receiptImages && !(parent && detail)) throw appError_('VALIDATION_ERROR', 'ข้อมูลไม่ถูกต้อง');
      if (parent && detail) {
        const imageEdit = patch.receiptImages ? receiptImageEdit_(parent, patch.receiptImages) : null;
        let added: SavedReceiptImages | null = null;
        let replaced: SavedReceipt;
        const receiptFiles = imageEdit ? { fileId: '', url: '', written: false } : null;
        try {
          markSaveStage_('before_images');
          if (imageEdit && imageEdit.add.length) added = saveReceiptImages_({ businessId: merged.businessId, date: merged.date, images: imageEdit.add }, parent.id);
          markSaveStage_('images');
          if (receiptFiles) {
            receiptFiles.fileId = imageEdit!.keep.map((image) => image.fileId).concat(added ? added.files.map((image) => image.fileId) : []).join(',');
            receiptFiles.url = imageEdit!.keep.map((image) => image.url).concat(added ? added.files.map((image) => image.url) : []).join(',');
          }
          replaced = createDetailedReceipt_(Object.assign({}, merged, { inputMethod: 'photo' }), detail, user, true, false, receiptFiles);
        } catch (error) {
          // Once the receipt row points at the new images they are kept; before that they would be left unreferenced.
          if (added && !(receiptFiles && receiptFiles.written)) added.file.setTrashed(true);
          throw error;
        }
        if (hasInstallments_(merged)) splitIntoInstallments_(replaced.transactionIds, merged.installmentMonths, merged.note);
        return replaced;
      }
      const changes = keys.filter((key) => ['receiptSummary', 'shippingAllocation', 'items', 'confirmMismatch', 'installmentMonths', 'savingsGoalId'].indexOf(key) < 0)
        .reduce((result: RowPatch<TransactionRow>, key) => { (result as Record<string, unknown>)[key] = merged[key as keyof typeof merged]; return result; }, {});
      changes.updatedAt = Utilities.formatDate(new Date(), appTimezone_(), "yyyy-MM-dd'T'HH:mm:ssXXX");
      if (detail) {
        updateRow_('transactions', id, { commitState: 'pending', updatedAt: changes.updatedAt });
        replaceReceiptItems_(id, detail, changes.updatedAt);
        updateRow_('transactions', id, Object.assign(changes, receiptTransactionFields_(detail), { commitState: 'committed' }));
      } else updateRow_('transactions', id, changes);
      if (hasInstallments_(merged)) changes.updatedAt = splitIntoInstallments_([id], merged.installmentMonths, merged.note);
      return { id: id, updatedAt: changes.updatedAt };
      });
      if (savingsGoal || savingsSheetExists_()) {
        syncSavingsSpend_(spendIds, saved.transactionIds || [saved.id], relinks ? savingsGoal : undefined, spendTotal);
        markSaveStage_('savings');
      }
      return saved;
    } finally {
      lock.releaseLock();
    }
  }); });
}

function deleteTransaction(id: string, expectedUpdatedAt: string): ApiResponse<{ id: string }> {
  return apiCall_(function () {
    const user = requireUser_();
    const lock = LockService.getScriptLock();
    lock.waitLock(30000);
    try {
      // A missing row is rejected by requireCommittedTransaction_ (or has no tombstone to clean up) before it is used.
      const current = findById_('transactions', id)!;
      const tombstone = current && current.receiptId ? findById_('receipts', current.receiptId) : null;
      const cleanup = tombstone && tombstone.status === 'deleted' && tombstone.commitState === 'pending';
      const parent = cleanup ? tombstone : requireCommittedTransaction_(current);
      if (parent && !isInstallment_(current)) current.updatedAt = parent.updatedAt;
      if (user.role !== 'owner' && current.createdBy !== user.email) throw appError_('UNAUTHORIZED', 'ไม่มีสิทธิ์เข้าใช้งาน');
      if (parent && user.role !== 'owner' && parent.createdBy !== user.email) throw appError_('UNAUTHORIZED', 'ไม่มีสิทธิ์เข้าใช้งาน');
      if (!expectedUpdatedAt || current.updatedAt !== expectedUpdatedAt) throw appError_('CONFLICT', 'ข้อมูลมีการเปลี่ยนแปลง กรุณาโหลดใหม่');
      const updatedAt = Utilities.formatDate(new Date(), appTimezone_(), "yyyy-MM-dd'T'HH:mm:ssXXX");
      if (parent && !cleanup) updateRow_('receipts', parent.id, { status: 'deleted', commitState: 'pending' });
      const transactionIds = parent ? readAll_('transactions').filter((row) => row.receiptId === parent.id).map((row) => row.id) : [id];
      transactionIds.forEach((transactionId) => updateRow_('transactions', transactionId, { status: 'deleted', updatedAt: updatedAt }));
      readAll_('receipt_items').filter((item) => transactionIds.indexOf(item.transactionId) >= 0 && item.status === 'active')
        .forEach((item) => updateRow_('receipt_items', item.id, { status: 'deleted', updatedAt: updatedAt }));
      if (parent) updateRow_('receipts', parent.id, { status: 'deleted', commitState: 'committed', updatedAt: updatedAt });
      if (savingsSheetExists_()) syncSavingsSpend_(transactionIds, [], null);
      return { id: id };
    } finally {
      lock.releaseLock();
    }
  });
}

// Read-only report for the owner. Run from the editor; nothing is written.
// sameLine: one receipt with two or more active items on the same line number.
// unlinked: active items without a receipt id on a transaction that now has a receipt (left over from editing before the receipt was added).
function findDuplicateReceiptItems(): ApiResponse<DuplicateReceiptItemsReport> {
  return apiCall_(function () {
    requireOwner_();
    const items = readAll_('receipt_items').filter((item) => item.status === 'active');
    const transactions = readAll_('transactions').reduce((result: Record<string, TransactionRow>, row) => { result[row.id] = row; return result; }, {});
    const groups = items.filter((item) => item.receiptId).reduce((result: Record<string, ReceiptItemRow[]>, item) => {
      const key = item.receiptId + '|' + item.lineNo;
      (result[key] || (result[key] = [])).push(item);
      return result;
    }, {});
    const sameLine = Object.keys(groups).filter((key) => groups[key].length > 1)
      .map((key) => ({ receiptId: groups[key][0].receiptId, lineNo: groups[key][0].lineNo, itemIds: groups[key].map((item) => item.id) }));
    const unlinkedByTransaction = items.filter((item) => !item.receiptId && transactions[item.transactionId] && transactions[item.transactionId].receiptId)
      .reduce((result: Record<string, string[]>, item) => { (result[item.transactionId] || (result[item.transactionId] = [])).push(item.id); return result; }, {});
    const unlinked = Object.keys(unlinkedByTransaction)
      .map((id) => ({ transactionId: id, receiptId: transactions[id].receiptId, itemIds: unlinkedByTransaction[id] }));
    const report = { sameLineCount: sameLine.length, sameLine: sameLine, unlinkedCount: unlinked.length, unlinked: unlinked };
    console.log(logSafe_('Receipt item duplicates ' + JSON.stringify(report)));
    return report;
  });
}
