function isValidDateString_(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false;
  const parts = value.split('-').map(Number);
  const date = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  return date.getUTCFullYear() === parts[0] && date.getUTCMonth() === parts[1] - 1 && date.getUTCDate() === parts[2];
}

function productNamesByTransactionId_(receiptItems) {
  return (receiptItems || []).reduce((result, item) => {
    const name = String(item.name || '').trim();
    if (item.status !== 'active' || item.lineKind === 'shipping' || !name) return result;
    const names = result[item.transactionId] || (result[item.transactionId] = []);
    if (names.indexOf(name) < 0) names.push(name);
    return result;
  }, {});
}

// Installment rows of one purchase share request_id and business_id with the first row, which alone carries the receipt.
function installmentSourcesByKey_(transactions) {
  return transactions.reduce((result, row) => {
    if (isInstallment_(row) && row.receiptId && row.status === 'active') result[row.requestId + '|' + row.businessId] = row;
    return result;
  }, {});
}

// Later installment rows borrow the first row's product names and receipt link for display only.
function transactionForClient_(transaction, businesses, categories, users, productNamesByTransactionId, installmentSources) {
  const source = isInstallment_(transaction) && !transaction.receiptId ? (installmentSources || {})[transaction.requestId + '|' + transaction.businessId] : null;
  const productNames = (productNamesByTransactionId || {})[transaction.id] || (source && (productNamesByTransactionId || {})[source.id]) || [];
  const business = businesses.find((item) => item.id === transaction.businessId) || {};
  const category = categories.find((item) => item.id === transaction.categoryId) || {};
  const user = users.find((item) => String(item.email).toLowerCase() === String(transaction.createdBy).toLowerCase()) || {};
  return {
    id: transaction.id,
    businessId: transaction.businessId,
    businessNameTh: business.nameTh || '',
    type: transaction.type,
    date: transaction.date,
    amount: Number(transaction.amount),
    categoryId: transaction.categoryId,
    categoryNameTh: category.nameTh || '',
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

function listTransactions(params) {
  return apiCall_(function () {
    const context = readDashboardContext_();
    params = params || {};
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
    const filtered = context.transactions.filter((transaction) =>
      transaction.status === 'active' &&
      transactionIsCommitted_(transaction, committedReceipts) &&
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

function blankReceiptValue_(value) { return value === null || value === undefined || value === ''; }

function normalizeReceiptPayload_(payload) {
  const normalized = Object.assign({}, payload);
  const summary = Object.assign({}, payload.receiptSummary || {});
  ['receiptTaxSatang', 'roundingSatang', 'shippingFeeSatang', 'shippingDiscountSatang'].forEach((key) => {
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
    if (blankReceiptValue_(item.baseAmountSatang) && Number.isSafeInteger(item.unitPriceSatang)) item.baseAmountSatang = item.unitPriceSatang * item.quantity;
    return item;
  });
  return normalized;
}

function prepareReceiptDetails_(payload) {
  if (!Array.isArray(payload.items)) return null;
  const inputSummary = payload.receiptSummary || {};
  const usesOrderContract = Object.prototype.hasOwnProperty.call(inputSummary, 'orderDiscountSatang') ||
    Object.prototype.hasOwnProperty.call(inputSummary, 'shippingFeeSatang') ||
    Object.prototype.hasOwnProperty.call(inputSummary, 'shippingDiscountSatang');
  payload = normalizeReceiptPayload_(payload);
  if (payload.inputMethod !== 'photo' || payload.items.length === 0) {
    throw appError_('VALIDATION_ERROR', 'ข้อมูลรายการสินค้าไม่ถูกต้อง');
  }
  const categories = readAll_('categories');
  const activeBusinesses = new Set(readAll_('businesses').filter((business) => isTrue_(business.active)).map((business) => business.id));
  const items = payload.items.map((item, index) => {
    const businessId = item.businessId || payload.businessId;
    const category = categories.find((candidate) => candidate.id === item.categoryId && candidate.businessId === businessId && candidate.type === payload.type && isTrue_(candidate.active));
    if (!String(item.name || '').trim() || !category || !activeBusinesses.has(businessId) || !Number.isFinite(item.quantity) || item.quantity <= 0 ||
        !Number.isSafeInteger(item.discountSatang) ||
        ['unitPriceSatang', 'baseAmountSatang'].some((key) => !blankReceiptValue_(item[key]) && (!Number.isSafeInteger(item[key]) || item[key] < 0)) ||
        ['taxSatang', 'finalAmountSatang'].some((key) => !Number.isSafeInteger(item[key]) || item[key] < 0) ||
        ['none', 'inclusive', 'exclusive'].indexOf(item.taxMode) < 0) {
      throw appError_('VALIDATION_ERROR', 'ข้อมูลรายการสินค้าไม่ถูกต้อง');
    }
    return {
      lineNo: index + 1, name: String(item.name).trim(), quantity: item.quantity === null ? '' : item.quantity,
      unitPriceSatang: item.unitPriceSatang === null ? '' : item.unitPriceSatang,
      baseAmountSatang: item.baseAmountSatang === null ? '' : item.baseAmountSatang,
      discountSatang: item.discountSatang === null ? '' : Math.abs(item.discountSatang),
      taxSatang: item.taxSatang === null ? '' : item.taxSatang, taxMode: item.taxMode,
      businessId: businessId, categoryId: item.categoryId, finalAmountSatang: item.finalAmountSatang,
      orderDiscountEligible: item.orderDiscountEligible !== false,
      shippingEligible: item.shippingEligible !== false,
      source: item.source === 'manual' ? 'manual' : 'ai'
    };
  });
  const summary = payload.receiptSummary || {};
  if (!Number.isSafeInteger(summary.roundingSatang) || !Number.isSafeInteger(summary.receiptTaxSatang) ||
      summary.receiptTaxSatang < 0 || ['none', 'inclusive', 'exclusive'].indexOf(summary.receiptTaxMode) < 0) {
    throw appError_('VALIDATION_ERROR', 'ข้อมูลจำนวนเงินในใบเสร็จไม่ถูกต้อง');
  }
  if (summary.paymentTotalSatang !== Math.round(Number(payload.amount) * 100)) {
    throw appError_('VALIDATION_ERROR', 'ยอดชำระไม่ตรงกับจำนวนเงิน');
  }
  if (usesOrderContract) {
    if (summary.paymentStatus !== 'confirmed' || ['all_products', 'selected_products', 'none'].indexOf(summary.couponScope) < 0) {
      throw appError_('VALIDATION_ERROR', 'กรุณายืนยันสถานะการชำระเงินและขอบเขตคูปอง');
    }
    let orderDiscount;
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
    let orderCalculation;
    try { orderCalculation = calculateOrderAllocation_(summary, items); } catch (_error) {
      throw appError_('VALIDATION_ERROR', 'ข้อมูลค่าจัดส่งหรือส่วนลดไม่ถูกต้อง');
    }
    const categoryByBusiness = {};
    orderCalculation.rows.filter((row) => row.lineKind === 'shipping').forEach((row) => {
      const category = categories.find((candidate) => candidate.id === row.categoryId &&
        candidate.businessId === row.businessId && candidate.type === payload.type && isTrue_(candidate.active));
      if (!category || !activeBusinesses.has(row.businessId)) throw appError_('VALIDATION_ERROR', 'หมวดหมู่ค่าจัดส่งไม่ถูกต้อง');
      categoryByBusiness[row.businessId] = row.categoryId;
    });
    if (orderCalculation.differenceSatang !== 0) {
      throw appError_('RECONCILIATION_REQUIRED', 'ยอดรวมไม่ตรงกัน กรุณาตรวจสอบและยืนยัน');
    }
    return { summary: summary, calculation: orderCalculation, items: orderCalculation.rows,
      shippingAllocation: { version: 1, categoryByBusiness: categoryByBusiness,
        zeroBasisBusinessId: summary.zeroBasisShippingBusinessId } };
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
  return { summary: summary, calculation: calculation, items: allocateReceiptAmounts_(items, summary.paymentTotalSatang) };
}

function replaceReceiptItems_(transactionId, detail, now) {
  readAll_('receipt_items').filter((item) => item.transactionId === transactionId && item.status === 'active')
    .forEach((item) => updateRow_('receipt_items', item.id, { status: 'deleted', updatedAt: now }));
  detail.items.forEach((item) => appendRow_('receipt_items', Object.assign({}, item, {
    id: Utilities.getUuid(), transactionId: transactionId, status: 'active', createdAt: now, updatedAt: now
  })));
}

function receiptTransactionFields_(detail) {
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

function committedReceiptIds_(receipts) {
  return (receipts || readAll_('receipts')).filter((receipt) => receipt.status === 'active' && receipt.commitState === 'committed')
    .reduce((result, receipt) => { result[receipt.id] = true; return result; }, {});
}

function transactionIsCommitted_(transaction, committedReceipts) {
  return (transaction.commitState === '' || transaction.commitState === 'committed') &&
    (!transaction.receiptId || committedReceipts[transaction.receiptId]);
}

function receiptParentFields_(payload, detail, receipt, user, now) {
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

function requireOrderReceiptSchema_(detail) {
  if (!detail.shippingAllocation) return;
  const required = {
    receipts: ['shipping_fee_satang', 'shipping_discount_satang', 'coupon_scope', 'payment_status', 'receipt_tax_scope', 'shipping_allocation_json'],
    receipt_items: ['line_kind', 'order_discount_eligible', 'order_discount_allocated_satang', 'shipping_eligible']
  };
  Object.keys(required).forEach((sheetName) => {
    const headers = getSheetData_(sheetName).headers;
    if (required[sheetName].some((header) => headers.indexOf(header) < 0)) {
      throw appError_('SCHEMA_UPDATE_REQUIRED', 'ต้องอัปเดตโครงสร้างข้อมูลก่อนบันทึก กรุณาติดต่อเจ้าของ');
    }
  });
}

function receiptChildFields_(payload, detail, parent, businessId, items, createdBy, now) {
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
function attachReceiptToTransaction_(current, payload, detail) {
  requireOrderReceiptSchema_(detail);
  const now = Utilities.formatDate(new Date(), appTimezone_(), "yyyy-MM-dd'T'HH:mm:ssXXX");
  const receiptId = Utilities.getUuid();
  const groups = detail.items.reduce((result, item) => {
    (result[item.businessId] || (result[item.businessId] = [])).push(item);
    return result;
  }, {});
  const businessIds = Object.keys(groups);
  const keptBusinessId = groups[current.businessId] ? current.businessId : businessIds[0];
  const ids = businessIds.reduce((result, businessId) => { result[businessId] = businessId === keptBusinessId ? current.id : Utilities.getUuid(); return result; }, {});
  const written = { image: null, parent: false, children: [], items: [], retired: [] };
  try {
    written.image = saveReceiptImage_(payload, receiptId);
    const parent = receiptParentFields_(payload, detail, { id: receiptId, fileId: written.image.fileId, url: written.image.url }, { email: current.createdBy }, now);
    appendRow_('receipts', parent);
    written.parent = true;
    businessIds.filter((businessId) => businessId !== keptBusinessId).forEach((businessId) => {
      appendRow_('transactions', Object.assign({ id: ids[businessId], createdAt: now }, receiptChildFields_(payload, detail, parent, businessId, groups[businessId], current.createdBy, now)));
      written.children.push(ids[businessId]);
    });
    detail.items.forEach((item) => {
      const id = Utilities.getUuid();
      appendRow_('receipt_items', Object.assign({}, item, { id: id, transactionId: ids[item.businessId], receiptId: receiptId, status: 'active', createdAt: now, updatedAt: now }));
      written.items.push(id);
    });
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
function createDetailedReceipt_(payload, detail, user, replaceCommitted, deferCommit) {
  requireOrderReceiptSchema_(detail);
  let parent = readAll_('receipts').find((receipt) => receipt.requestId === payload.requestId);
  if (parent && user.role !== 'owner' && parent.createdBy !== user.email) throw appError_('UNAUTHORIZED', 'ไม่มีสิทธิ์เข้าใช้งาน');
  if (parent && parent.status !== 'active') throw appError_('CONFLICT', 'รายการนี้ถูกลบแล้ว กรุณาเริ่มรายการใหม่');
  if (parent && parent.commitState === 'committed' && !replaceCommitted) {
    const ids = readAll_('transactions').filter((row) => row.receiptId === parent.id && row.status === 'active').map((row) => row.id);
    return { id: ids[0], receiptId: parent.id, transactionIds: ids };
  }
  const now = Utilities.formatDate(new Date(), appTimezone_(), "yyyy-MM-dd'T'HH:mm:ssXXX");
  let savedImage = null;
  if (!parent) {
    const receiptId = Utilities.getUuid();
    try {
      savedImage = saveReceiptImage_(payload, receiptId);
      appendRow_('receipts', receiptParentFields_(payload, detail, { id: receiptId, fileId: savedImage.fileId, url: savedImage.url }, user, now));
      parent = findById_('receipts', receiptId);
    } catch (error) {
      if (savedImage && savedImage.file) savedImage.file.setTrashed(true);
      throw error;
    }
  } else {
    updateRow_('receipts', parent.id, Object.assign(receiptParentFields_(payload, detail, { id: parent.id, fileId: parent.receiptFileId, url: parent.receiptUrl }, user, parent.createdAt || now), { createdBy: parent.createdBy, updatedAt: parent.updatedAt }));
  }
  const groups = detail.items.reduce((result, item) => {
    (result[item.businessId] || (result[item.businessId] = [])).push(item);
    return result;
  }, {});
  const existingChildren = readAll_('transactions').filter((row) => row.receiptId === parent.id);
  const transactionIds = [];
  Object.keys(groups).forEach((businessId) => {
    const items = groups[businessId];
    let child = existingChildren.find((row) => row.businessId === businessId);
    const fields = receiptChildFields_(payload, detail, parent, businessId, items, child ? child.createdBy : parent.createdBy, now);
    if (child) updateRow_('transactions', child.id, fields);
    else {
      child = { id: Utilities.getUuid() };
      appendRow_('transactions', Object.assign({ id: child.id, createdAt: parent.createdAt || now }, fields));
    }
    transactionIds.push(child.id);
  });
  existingChildren.filter((row) => !groups[row.businessId]).forEach((row) => updateRow_('transactions', row.id, { status: 'deleted', updatedAt: now }));
  readAll_('receipt_items').filter((item) => item.receiptId === parent.id && item.status === 'active')
    .forEach((item) => updateRow_('receipt_items', item.id, { status: 'deleted', updatedAt: now }));
  detail.items.forEach((item) => {
    const childId = transactionIds[Object.keys(groups).indexOf(item.businessId)];
    appendRow_('receipt_items', Object.assign({}, item, { id: Utilities.getUuid(), transactionId: childId, receiptId: parent.id, status: 'active', createdAt: now, updatedAt: now }));
  });
  transactionIds.forEach((id) => updateRow_('transactions', id, { commitState: 'committed', updatedAt: now }));
  if (!deferCommit) updateRow_('receipts', parent.id, { commitState: 'committed', updatedAt: now });
  return { id: transactionIds[0], receiptId: parent.id, transactionIds: transactionIds };
}

function addDaysToDateString_(dateString, days) {
  const parts = dateString.split('-').map(Number);
  const date = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + days));
  return [date.getUTCFullYear(), String(date.getUTCMonth() + 1).padStart(2, '0'), String(date.getUTCDate()).padStart(2, '0')].join('-');
}

// Installment dates keep the first date's day, clamped to the last day of shorter months.
function addMonthsToDateString_(dateString, months) {
  const parts = dateString.split('-').map(Number);
  const first = new Date(Date.UTC(parts[0], parts[1] - 1 + months, 1));
  const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return [first.getUTCFullYear(), String(first.getUTCMonth() + 1).padStart(2, '0'), String(Math.min(parts[2], lastDay)).padStart(2, '0')].join('-');
}

function hasInstallments_(payload) {
  return payload.installmentMonths !== undefined && payload.installmentMonths !== null && payload.installmentMonths !== '';
}

function formatInstallmentAmount_(value) {
  return new Intl.NumberFormat('en-US', { minimumFractionDigits: Number.isInteger(value) ? 0 : 2, maximumFractionDigits: 2 }).format(value);
}

// Turns each saved transaction into the first of monthly installments and appends the rest as independent transactions.
// The remainder goes to the last installment so the parts add up to the original amount.
// A row that is already an installment is skipped, so a retried request only finishes the rows that are missing.
// Copies left by an earlier failed attempt are removed first. Copies are written pending and committed last; on failure
// they are marked deleted and the first rows get their original amount and note back.
function splitIntoInstallments_(transactionIds, months, userNote) {
  const unit = appGeneralSettings_().currencyFormat.decimals ? 100 : 1;
  const now = Utilities.formatDate(new Date(), appTimezone_(), "yyyy-MM-dd'T'HH:mm:ssXXX");
  const suffix = String(userNote || '').trim();
  const firsts = [];
  const copies = [];
  const updated = [];
  try {
    const rows = readAll_('transactions');
    transactionIds.forEach((id) => {
      const row = rows.find((candidate) => candidate.id === id);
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

function isInstallment_(transaction) {
  return Number(transaction.installmentMonths) > 0;
}

// keptDate: an installment row's saved date, which may be in the future and stays valid while unchanged.
function validateTransactionPayload_(payload, keptDate) {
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
  if (payload.inputMethod === 'photo' && (!payload.image || payload.image.mimeType !== 'image/jpeg' || !payload.image.base64 || payload.image.base64.length > 15 * 1024 * 1024)) throw appError_('VALIDATION_ERROR', 'ไฟล์รูปไม่ถูกต้อง');
  if (payload.inputMethod === 'manual' && payload.image) throw appError_('VALIDATION_ERROR', 'ข้อมูลไม่ถูกต้อง');
  if (payload.paymentMethod && ['cash', 'transfer', 'card', 'other'].indexOf(payload.paymentMethod) === -1) {
    throw appError_('VALIDATION_ERROR', 'ข้อมูลไม่ถูกต้อง');
  }
  if (hasInstallments_(payload) && (!Number.isInteger(payload.installmentMonths) || payload.installmentMonths < 2 || payload.installmentMonths > 36 ||
      payload.type !== 'expense' || payload.paymentMethod !== 'card')) {
    throw appError_('VALIDATION_ERROR', 'จำนวนเดือนผ่อนชำระไม่ถูกต้อง');
  }
}

function createTransaction(payload) {
  return apiCall_(function () {
    const user = requireUser_();
    validateTransactionPayload_(payload);
    const lock = LockService.getScriptLock();
    lock.waitLock(30000);
    try {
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
      let receipt = null;
      if (!existing) {
        try {
          if (payload.inputMethod === 'photo') receipt = saveReceiptImage_(payload, id);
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
    } finally {
      lock.releaseLock();
    }
  });
}

function requireCommittedTransaction_(transaction) {
  const parent = transaction && transaction.receiptId ? findById_('receipts', transaction.receiptId) : null;
  if (!transaction || transaction.status !== 'active' ||
      (transaction.commitState !== '' && transaction.commitState !== 'committed') ||
      (transaction.receiptId && (!parent || parent.status !== 'active' || parent.commitState !== 'committed'))) {
    throw appError_('NOT_FOUND', 'ไม่พบรายการนี้');
  }
  return parent;
}

function getTransactionDetail(id) {
  return apiCall_(function () {
    const user = requireUser_();
    const transaction = findById_('transactions', id);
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

function updateTransaction(id, patch) {
  return apiCall_(function () {
    const user = requireUser_();
    patch = patch || {};
    const allowed = ['businessId', 'type', 'date', 'amount', 'categoryId', 'vendor', 'note', 'paymentMethod', 'receiptSummary', 'shippingAllocation', 'items', 'confirmMismatch', 'installmentMonths'];
    const keys = Object.keys(patch).filter((key) => key !== 'expectedUpdatedAt');
    if (patch.image) allowed.push('image', 'aiConfidence', 'aiModel');
    if (!patch.expectedUpdatedAt || keys.some((key) => allowed.indexOf(key) === -1)) {
      throw appError_('VALIDATION_ERROR', 'ข้อมูลไม่ถูกต้อง');
    }
    const lock = LockService.getScriptLock();
    lock.waitLock(30000);
    try {
      const current = findById_('transactions', id);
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
      // Receipts of installment rows are read-only, so a split amount is never recalculated from the line items.
      if (isInstallment_(current) && (patch.image || Array.isArray(patch.items))) {
        throw appError_('VALIDATION_ERROR', 'รายการผ่อนชำระนี้แก้ไขใบเสร็จไม่ได้');
      }
      if (patch.image) {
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
      if (parent && detail) {
        const replaced = createDetailedReceipt_(Object.assign({}, merged, { inputMethod: 'photo' }), detail, user, true);
        if (hasInstallments_(merged)) splitIntoInstallments_(replaced.transactionIds, merged.installmentMonths, merged.note);
        return replaced;
      }
      const changes = keys.filter((key) => ['receiptSummary', 'shippingAllocation', 'items', 'confirmMismatch', 'installmentMonths'].indexOf(key) < 0)
        .reduce((result, key) => { result[key] = merged[key]; return result; }, {});
      changes.updatedAt = Utilities.formatDate(new Date(), appTimezone_(), "yyyy-MM-dd'T'HH:mm:ssXXX");
      if (detail) {
        updateRow_('transactions', id, { commitState: 'pending', updatedAt: changes.updatedAt });
        replaceReceiptItems_(id, detail, changes.updatedAt);
        updateRow_('transactions', id, Object.assign(changes, receiptTransactionFields_(detail), { commitState: 'committed' }));
      } else updateRow_('transactions', id, changes);
      if (hasInstallments_(merged)) changes.updatedAt = splitIntoInstallments_([id], merged.installmentMonths, merged.note);
      return { id: id, updatedAt: changes.updatedAt };
    } finally {
      lock.releaseLock();
    }
  });
}

function deleteTransaction(id, expectedUpdatedAt) {
  return apiCall_(function () {
    const user = requireUser_();
    const lock = LockService.getScriptLock();
    lock.waitLock(30000);
    try {
      const current = findById_('transactions', id);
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
      return { id: id };
    } finally {
      lock.releaseLock();
    }
  });
}

// Read-only report for the owner. Run from the editor; nothing is written.
// sameLine: one receipt with two or more active items on the same line number.
// unlinked: active items without a receipt id on a transaction that now has a receipt (left over from editing before the receipt was added).
function findDuplicateReceiptItems() {
  return apiCall_(function () {
    requireOwner_();
    const items = readAll_('receipt_items').filter((item) => item.status === 'active');
    const transactions = readAll_('transactions').reduce((result, row) => { result[row.id] = row; return result; }, {});
    const groups = items.filter((item) => item.receiptId).reduce((result, item) => {
      const key = item.receiptId + '|' + item.lineNo;
      (result[key] || (result[key] = [])).push(item);
      return result;
    }, {});
    const sameLine = Object.keys(groups).filter((key) => groups[key].length > 1)
      .map((key) => ({ receiptId: groups[key][0].receiptId, lineNo: groups[key][0].lineNo, itemIds: groups[key].map((item) => item.id) }));
    const unlinkedByTransaction = items.filter((item) => !item.receiptId && transactions[item.transactionId] && transactions[item.transactionId].receiptId)
      .reduce((result, item) => { (result[item.transactionId] || (result[item.transactionId] = [])).push(item.id); return result; }, {});
    const unlinked = Object.keys(unlinkedByTransaction)
      .map((id) => ({ transactionId: id, receiptId: transactions[id].receiptId, itemIds: unlinkedByTransaction[id] }));
    const report = { sameLineCount: sameLine.length, sameLine: sameLine, unlinkedCount: unlinked.length, unlinked: unlinked };
    console.log('Receipt item duplicates ' + JSON.stringify(report));
    return report;
  });
}
