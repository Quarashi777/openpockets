function parseSatang_(value: unknown): Satang | null {
  if (value === null || value === undefined || value === '') return null;
  var text = String(value).trim().replace(/,/g, '');
  var match = /^([+-]?)(\d+)(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) throw new Error('Invalid THB amount');
  var whole = Number(match[2]);
  var fraction = Number((match[3] || '').padEnd(2, '0'));
  var satang = whole * 100 + fraction;
  if (!Number.isSafeInteger(satang)) throw new Error('THB amount is too large');
  return match[1] === '-' ? -satang : satang;
}

function normalizeDiscountSatang_(value: unknown): Satang | null {
  var satang = parseSatang_(value);
  return satang === null ? null : Math.abs(satang);
}

function resolveOrderDiscountSatang_(summary: ReceiptSummary): Satang {
  var hasOrder = summary.orderDiscountSatang !== null && summary.orderDiscountSatang !== undefined && summary.orderDiscountSatang !== '';
  var hasLegacy = summary.receiptDiscountSatang !== null && summary.receiptDiscountSatang !== undefined && summary.receiptDiscountSatang !== '';
  var order = hasOrder ? Math.abs(summary.orderDiscountSatang as number) : null;
  var legacy = hasLegacy ? Math.abs(summary.receiptDiscountSatang as number) : null;
  if (hasOrder && hasLegacy && order !== legacy) throw new Error('Order discount fields conflict');
  return hasOrder ? order! : (hasLegacy ? legacy! : 0);
}

function allocateIntegerByWeight_(amount: number, entries: { weight: number; order: number }[]): number[] {
  if (!Number.isSafeInteger(amount)) throw new Error('Invalid allocation amount');
  if (!entries.length) {
    if (amount !== 0) throw new Error('No allocation targets');
    return [];
  }
  var magnitude = Math.abs(amount);
  var sign = amount < 0 ? -1 : 1;
  var totalWeight = entries.reduce(function (sum, entry) { return sum + entry.weight; }, 0);
  if (!Number.isSafeInteger(totalWeight) || totalWeight <= 0) throw new Error('Allocation basis must be positive');
  var shares = entries.map(function (entry, index) {
    var numerator = magnitude * entry.weight;
    return { index: index, value: Math.floor(numerator / totalWeight), remainder: numerator % totalWeight,
      order: Number(entry.order) || index + 1 };
  });
  var assigned = shares.reduce(function (sum, share) { return sum + share.value; }, 0);
  shares.slice().sort(function (a, b) {
    return b.remainder - a.remainder || a.order - b.order;
  }).slice(0, magnitude - assigned).forEach(function (share) { share.value += 1; });
  return shares.map(function (share) { return share.value * sign; });
}

function integerOrNull_(value: unknown): number | null {
  return Number.isSafeInteger(value) ? value as number : null;
}

function calculateItemFinalSatang_(item: CheckedReceiptLine): Satang | null {
  var finalAmount = integerOrNull_(item.finalAmountSatang);
  if (finalAmount !== null) return finalAmount;

  var baseAmount = integerOrNull_(item.baseAmountSatang);
  var discount = integerOrNull_(item.discountSatang);
  var tax = integerOrNull_(item.taxSatang);
  var taxMode = item.taxMode;
  if (baseAmount === null || discount === null || tax === null ||
      ['none', 'inclusive', 'exclusive'].indexOf(taxMode) === -1) return null;

  return baseAmount - Math.abs(discount) + (taxMode === 'exclusive' ? tax : 0);
}

function incompleteReceiptCalculation_(): ReceiptCalculation {
  return {
    itemSubtotalSatang: null,
    calculatedTotalSatang: null,
    differenceSatang: null,
    reconciliationStatus: 'incomplete'
  };
}

function calculateReceipt_(summary: ReceiptSummary, items: CheckedReceiptLine[]): ReceiptCalculation {
  var paymentTotal = integerOrNull_(summary.paymentTotalSatang);
  var receiptDiscount = integerOrNull_(summary.receiptDiscountSatang);
  var receiptTax = integerOrNull_(summary.receiptTaxSatang);
  var rounding = integerOrNull_(summary.roundingSatang);
  var taxMode = summary.receiptTaxMode;
  if (paymentTotal === null || receiptDiscount === null || receiptTax === null ||
      rounding === null || ['none', 'inclusive', 'exclusive'].indexOf(taxMode!) === -1) {
    return incompleteReceiptCalculation_();
  }

  var finals = items.map(calculateItemFinalSatang_);
  if (finals.some(function (amount) { return amount === null; })) {
    return incompleteReceiptCalculation_();
  }
  var itemSubtotal = finals.reduce(function (sum: number, amount) { return sum + amount!; }, 0);
  var calculated = itemSubtotal - Math.abs(receiptDiscount) +
    (taxMode === 'exclusive' ? receiptTax : 0) + rounding;
  var difference = paymentTotal - calculated;
  return {
    itemSubtotalSatang: itemSubtotal,
    calculatedTotalSatang: calculated,
    differenceSatang: difference,
    reconciliationStatus: difference === 0 ? 'matched' : 'mismatch'
  };
}

function allocateReceiptAmounts_(items: CheckedReceiptLine[], paymentTotalSatang: Satang): AllocatedReceiptLine[] {
  if (!items.length) return [];
  if (!Number.isSafeInteger(paymentTotalSatang)) throw new Error('Invalid payment total');
  var finals = items.map(function (item) {
    if (!Number.isSafeInteger(item.finalAmountSatang) || item.finalAmountSatang < 0) {
      throw new Error('Invalid item final amount');
    }
    return item.finalAmountSatang;
  });
  var subtotal = finals.reduce(function (sum, amount) { return sum + amount; }, 0);
  var adjustment = paymentTotalSatang - subtotal;
  var magnitude = Math.abs(adjustment);
  var sign = adjustment < 0 ? -1 : 1;
  var weightTotal = subtotal;
  var shares = finals.map(function (amount, index) {
    var numerator = weightTotal ? magnitude * amount : magnitude;
    var denominator = weightTotal || items.length;
    return {
      index: index,
      amount: Math.floor(numerator / denominator),
      remainder: numerator % denominator,
      lineNo: Number(items[index].lineNo) || index + 1
    };
  });
  var assigned = shares.reduce(function (sum, share) { return sum + share.amount; }, 0);
  shares.slice().sort(function (a, b) {
    return b.remainder - a.remainder || a.lineNo - b.lineNo;
  }).slice(0, magnitude - assigned).forEach(function (share) { share.amount += 1; });

  return items.map(function (item, index) {
    var allocatedAdjustment = shares[index].amount * sign;
    var allocatedAmount = finals[index] + allocatedAdjustment;
    if (allocatedAmount < 0) throw new Error('Allocation would make an item negative');
    return Object.assign({}, item, {
      allocatedAdjustmentSatang: allocatedAdjustment,
      allocatedAmountSatang: allocatedAmount
    });
  });
}

function calculateOrderAllocation_(summary: ReceiptSummary, items: CheckedReceiptLine[]): OrderAllocation {
  var orderDiscount = resolveOrderDiscountSatang_(summary);
  var shippingFee = integerOrNull_(summary.shippingFeeSatang);
  var shippingDiscount = integerOrNull_(summary.shippingDiscountSatang);
  var tax = integerOrNull_(summary.receiptTaxSatang);
  var rounding = integerOrNull_(summary.roundingSatang);
  if ([shippingFee, shippingDiscount, tax, rounding].some(function (value) { return value === null; })) {
    throw new Error('Incomplete order amounts');
  }
  if (tax! < 0 || ['none', 'inclusive', 'exclusive'].indexOf(summary.receiptTaxMode!) < 0) {
    throw new Error('Invalid receipt tax');
  }
  shippingFee = Math.abs(shippingFee!);
  shippingDiscount = Math.abs(shippingDiscount!);
  if (shippingDiscount > shippingFee) throw new Error('Shipping discount exceeds shipping fee');
  var netShipping = shippingFee - shippingDiscount;

  var productRows = items.map(function (item, index) {
    var finalAmount = integerOrNull_(item.finalAmountSatang);
    if (finalAmount === null || finalAmount < 0 || !item.businessId || !item.categoryId) {
      throw new Error('Invalid product row');
    }
    return Object.assign({}, item, { lineKind: 'product', lineNo: Number(item.lineNo) || index + 1,
      finalAmountSatang: finalAmount, orderDiscountAllocatedSatang: 0 }) as AllocatedReceiptLine;
  });
  var eligibleDiscountRows = productRows.filter(function (row) { return row.orderDiscountEligible !== false; });
  var discountBasis = eligibleDiscountRows.reduce(function (sum, row) { return sum + row.finalAmountSatang; }, 0);
  if (!Number.isSafeInteger(discountBasis)) throw new Error('Unsafe discount basis');
  if (orderDiscount > discountBasis) throw new Error('Order discount exceeds eligible products');
  var discountShares = orderDiscount === 0 ? eligibleDiscountRows.map(function () { return 0; }) :
    allocateIntegerByWeight_(orderDiscount, eligibleDiscountRows.map(function (row) {
      return { weight: row.finalAmountSatang, order: row.lineNo };
    }));
  eligibleDiscountRows.forEach(function (row, index) { row.orderDiscountAllocatedSatang = discountShares[index]; });
  productRows.forEach(function (row) {
    row.allocatedAmountSatang = row.finalAmountSatang - row.orderDiscountAllocatedSatang!;
    row.allocatedAdjustmentSatang = -row.orderDiscountAllocatedSatang!;
  });

  var shippingRows: AllocatedReceiptLine[] = [];
  if (netShipping > 0) {
    var businessWeights: Record<string, number> = {};
    productRows.filter(function (row) { return row.shippingEligible !== false; }).forEach(function (row) {
      businessWeights[row.businessId] = (businessWeights[row.businessId] || 0) + row.allocatedAmountSatang;
    });
    var businesses = Object.keys(businessWeights).filter(function (id) { return businessWeights[id] > 0; }).sort();
    if (!businesses.length) {
      if (!summary.zeroBasisShippingBusinessId) throw new Error('Shipping business is required for a zero basis');
      businesses = [summary.zeroBasisShippingBusinessId];
      businessWeights[businesses[0]] = 1;
    }
    var shippingShares = allocateIntegerByWeight_(netShipping, businesses.map(function (id, index) {
      return { weight: businessWeights[id], order: index + 1 };
    }));
    businesses.forEach(function (businessId, index) {
      var categoryId = summary.shippingCategoryByBusiness && summary.shippingCategoryByBusiness[businessId];
      if (!categoryId) throw new Error('Shipping category is required');
      shippingRows.push({ lineKind: 'shipping', lineNo: productRows.length + index + 1, businessId: businessId,
        categoryId: categoryId, finalAmountSatang: shippingShares[index], orderDiscountAllocatedSatang: 0,
        allocatedAdjustmentSatang: 0, allocatedAmountSatang: shippingShares[index] });
    });
  }

  var rows = productRows.concat(shippingRows);
  var roundingBasis = rows.map(function (row) { return row.allocatedAmountSatang; });
  var taxMode = summary.receiptTaxMode;
  var externalTax = taxMode === 'exclusive' ? tax : 0;
  if (taxMode === 'exclusive' && ['products_only', 'all_charges'].indexOf(summary.receiptTaxScope!) === -1) {
    throw new Error('Receipt tax scope is required');
  }
  var taxRows = summary.receiptTaxScope === 'all_charges' ? rows : productRows;
  if (externalTax) {
    var taxShares = allocateIntegerByWeight_(externalTax, taxRows.map(function (row) {
      return { weight: row.allocatedAmountSatang, order: row.lineNo };
    }));
    taxRows.forEach(function (row, index) {
      row.allocatedAdjustmentSatang += taxShares[index];
      row.allocatedAmountSatang += taxShares[index];
    });
  }
  if (rounding) {
    var roundingRows = rows.filter(function (_row, index) { return roundingBasis[index] > 0; });
    var roundingShares = allocateIntegerByWeight_(rounding, roundingRows.map(function (row) {
      return { weight: roundingBasis[rows.indexOf(row)], order: row.lineNo };
    }));
    roundingRows.forEach(function (row, index) {
      row.allocatedAdjustmentSatang += roundingShares[index];
      row.allocatedAmountSatang += roundingShares[index];
      if (row.allocatedAmountSatang < 0) throw new Error('Rounding makes a row negative');
    });
  }
  var calculatedTotal = rows.reduce(function (sum, row) { return sum + row.allocatedAmountSatang; }, 0);
  if (!Number.isSafeInteger(calculatedTotal) || rows.some(function (row) {
    return !Number.isSafeInteger(row.allocatedAmountSatang) || row.allocatedAmountSatang < 0;
  })) throw new Error('Invalid allocated amounts');
  var paymentTotal = integerOrNull_(summary.paymentTotalSatang);
  var childMap: Record<string, number> = {};
  rows.forEach(function (row) { childMap[row.businessId] = (childMap[row.businessId] || 0) + row.allocatedAmountSatang; });
  return {
    itemSubtotalSatang: productRows.reduce(function (sum, row) { return sum + row.finalAmountSatang; }, 0),
    orderDiscountSatang: orderDiscount,
    shippingFeeSatang: shippingFee,
    shippingDiscountSatang: shippingDiscount,
    netShippingSatang: netShipping,
    calculatedTotalSatang: calculatedTotal,
    differenceSatang: paymentTotal === null ? null : paymentTotal - calculatedTotal,
    reconciliationStatus: paymentTotal === null ? 'incomplete' : (paymentTotal === calculatedTotal ? 'matched' : 'mismatch'),
    rows: rows,
    childTotals: Object.keys(childMap).sort().map(function (businessId) {
      return { businessId: businessId, amountSatang: childMap[businessId] };
    })
  };
}
