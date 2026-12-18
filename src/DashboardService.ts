function committedTransaction_(transaction: TransactionRow, committedReceipts?: Record<string, boolean>): boolean {
  return transaction.status === 'active' && (!transaction.commitState || transaction.commitState === 'committed') &&
    (!transaction.receiptId || !committedReceipts || committedReceipts[transaction.receiptId]);
}

function receiptItemsByTransactionId_(receiptItems: ReceiptItemRow[] | undefined): Record<string, ReceiptItemRow[]> {
  return (receiptItems || []).reduce((result: Record<string, ReceiptItemRow[]>, item) => {
    if (item.status === 'active') (result[item.transactionId] || (result[item.transactionId] = [])).push(item);
    return result;
  }, {});
}

function categoryAmounts_(transactions: TransactionRow[], receiptItems: ReceiptItemRow[]): CategoryAmount[] {
  const itemsByTransactionId = receiptItemsByTransactionId_(receiptItems);
  return transactions.reduce((rows: CategoryAmount[], transaction) => {
    const hasItems = transaction.hasLineItems === true || String(transaction.hasLineItems).toLowerCase() === 'true';
    const items = hasItems ? (itemsByTransactionId[transaction.id] || []) : [];
    if (items.length) items.forEach((item) => rows.push({ businessId: transaction.businessId, type: transaction.type, categoryId: item.categoryId, amount: Number(item.allocatedAmountSatang) / 100 }));
    else rows.push({ businessId: transaction.businessId, type: transaction.type, categoryId: transaction.categoryId, amount: Number(transaction.amount) });
    return rows;
  }, []);
}

function aggregateDashboard_(transactions: TransactionRow[], period: Period): { summary: MoneySummary; series: Dashboard['series'] } {
  const active = transactions.filter((transaction) => committedTransaction_(transaction) && transaction.date >= period.from && transaction.date <= period.to);
  const summary = { income: 0, expense: 0 };
  const bucketsByKey = period.buckets.reduce((result: Record<string, Dashboard['series'][number]>, bucket) => {
    result[bucket.key] = { label: bucket.label, income: 0, expense: 0 }; return result;
  }, {});
  active.forEach((transaction) => {
    const amount = Number(transaction.amount);
    summary[transaction.type] += amount;
    const key = period.range === 'month' ? transaction.date.slice(0, 7) : period.range === 'week' ? weekStartDateString_(transaction.date, period.weekStart) : transaction.date;
    if (bucketsByKey[key]) bucketsByKey[key][transaction.type] += amount;
  });
  const series = period.buckets.map((bucket) => bucketsByKey[bucket.key]);
  return { summary: { income: summary.income, expense: summary.expense, net: summary.income - summary.expense }, series: series };
}

function committedReceiptIdsFrom_(receipts: ReceiptRow[]): Record<string, boolean> {
  return receipts.filter((receipt) => receipt.status === 'active' && receipt.commitState === 'committed')
    .reduce((result: Record<string, boolean>, receipt) => { result[receipt.id] = true; return result; }, {});
}

// The week start lives in settings, so the dashboard reads that range in the same batchGet.
// A spreadsheet from before the savings sheet has no savings range to read.
function dashboardSheetNames_(): SheetName[] {
  return (['users', 'businesses', 'categories', 'receipts', 'transactions', 'receipt_items', 'settings'] as SheetName[])
    .concat(savingsSheetExists_() ? ['savings'] : []);
}

function getDashboard(params: DashboardParams): ApiResponse<Dashboard> {
  return apiCall_(function () {
    return dashboardFromContext_(readDashboardBatch_(dashboardSheetNames_(), requireUser_), params);
  });
}

// Shared by getDashboard and getBootstrap, which reads the same sheets for the first home screen.
function dashboardFromContext_(context: DashboardContext, params: DashboardParams): Dashboard {
    const users = context.users;
    params = params || {} as DashboardParams;
    if (!isValidDateString_(params.anchorDate) || ['day', 'week', 'month'].indexOf(params.range) === -1) {
      throw appError_('VALIDATION_ERROR', 'วันที่ไม่ถูกต้อง');
    }
    const businesses = context.businesses;
    if (params.businessId !== 'ALL' && !businesses.some((business) => business.id === params.businessId)) {
      throw appError_('VALIDATION_ERROR', 'ไม่พบบัญชีนี้');
    }
    const categories = context.categories;
    const general = generalSettingsFrom_(context.settings!.reduce((result: SettingsMap, item) => { result[item.key] = item.value; return result; }, {}));
    const period = getPeriod_(params.range, params.anchorDate, general.weekStart);
    const committedReceipts = committedReceiptIdsFrom_(context.receipts);
    const waiting = waitingInstallmentIds_(context.transactions, (transaction) => committedTransaction_(transaction, committedReceipts));
    const transactions = context.transactions.filter((transaction) =>
      committedTransaction_(transaction, committedReceipts) && !waiting[transaction.id] && (params.businessId === 'ALL' || transaction.businessId === params.businessId));
    const receiptItems = context.receiptItems;
    const productNamesByTransactionId = productNamesByTransactionId_(receiptItems);
    const aggregate = aggregateDashboard_(transactions, period);
    const savingsRows = context.savings || [];
    const inScope = (id: string) => params.businessId === 'ALL' || id === params.businessId;
    // The timezone comes from the settings range already read, so "today" costs no extra read.
    const today = Utilities.formatDate(new Date(), general.timezone, 'yyyy-MM-dd');
    const active = transactions.filter((transaction) => transaction.date >= period.from && transaction.date <= period.to);
    const expenseTotal = aggregate.summary.expense;
    const categoryTotals = categoryAmounts_(active, receiptItems).filter((entry) => entry.type === 'expense').reduce((result: Record<string, number>, entry) => {
      const key = entry.businessId + '|' + entry.categoryId;
      result[key] = (result[key] || 0) + entry.amount;
      return result;
    }, {});
    const byCategory = Object.keys(categoryTotals).map((key) => {
      const parts = key.split('|');
      const business = businesses.find((item) => item.id === parts[0]) || {} as Partial<BusinessRow>;
      const category = categories.find((item) => item.id === parts[1]) || {} as Partial<CategoryRow>;
      return { categoryId: parts[1], businessId: parts[0], businessNameTh: business.nameTh || '', businessNameEn: business.nameEn || '', nameTh: category.nameTh || '', nameEn: category.nameEn || '', amount: categoryTotals[key], ratio: expenseTotal ? categoryTotals[key] / expenseTotal : 0 };
    }).sort((left, right) => right.amount - left.amount);
    const installmentSources = installmentSourcesByKey_(context.transactions.filter((transaction) => committedTransaction_(transaction, committedReceipts)));
    const recent = active.slice().sort((left, right) => right.date.localeCompare(left.date) || String(right.createdAt).localeCompare(String(left.createdAt)))
      .slice(0, 10).map((transaction) => transactionForClient_(transaction, businesses, categories, users, productNamesByTransactionId, installmentSources));
    return {
      period: { from: period.from, to: period.to, label: period.label, range: period.range },
      summary: aggregate.summary,
      series: aggregate.series,
      byCategory: byCategory,
      recent: recent,
      balances: savingsBalances_(transactions, savingsRows, inScope, today),
      periodSavingsSatang: savingsAmountSatang_(savingsRows, 'deposit', inScope, period.from, period.to) - savingsAmountSatang_(savingsRows, 'withdraw', inScope, period.from, period.to)
    };
}

// Rows for the period's transactions by payment method; a blank or unrecognised method goes to the '' row so the rows always add up to the totals.
function paymentBreakdown_(transactions: TransactionRow[]): PaymentBreakdownRow[] {
  const methods: (PaymentMethod | '')[] = ['cash', 'transfer', 'card', 'other', ''];
  const counted = transactions.filter((item) => item.type === 'income' || item.type === 'expense');
  const expenseTotal = counted.filter((item) => item.type === 'expense').reduce((sum, item) => sum + Number(item.amount), 0);
  return methods.map((method) => {
    const rows = counted.filter((item) => (methods.indexOf(item.paymentMethod) >= 0 ? item.paymentMethod : '') === method);
    const total = (type: TransactionType) => rows.filter((item) => item.type === type).reduce((sum, item) => sum + Number(item.amount), 0);
    const income = total('income');
    const expense = total('expense');
    return { method: method, income: income, expense: expense, net: income - expense, count: rows.length, expenseRatio: expenseTotal ? expense / expenseTotal : 0 };
  }).filter((row) => row.count > 0);
}

function getProfitLoss(params: ProfitLossParams): ApiResponse<ProfitLoss> {
  return apiCall_(function () {
    // One batchGet like home: reading the sheets one by one took about 5 s.
    const context = readDashboardBatch_((['users', 'businesses', 'categories', 'receipts', 'transactions', 'receipt_items'] as SheetName[])
      .concat(savingsSheetExists_() ? ['savings'] : []), requireUser_);
    params = params || {} as ProfitLossParams;
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(params.month || ''))) throw appError_('VALIDATION_ERROR', 'วันที่ไม่ถูกต้อง');
    const businesses = context.businesses.slice().sort((a,b)=>Number(a.sortOrder)-Number(b.sortOrder));
    if (params.businessId !== 'ALL' && !businesses.some((item)=>item.id===params.businessId)) throw appError_('VALIDATION_ERROR', 'ไม่พบบัญชีนี้');
    const committedReceipts = committedReceiptIdsFrom_(context.receipts);
    const allTransactions = context.transactions;
    const waiting = waitingInstallmentIds_(allTransactions,(item)=>committedTransaction_(item,committedReceipts));
    const monthTransactions = allTransactions.filter((item)=>committedTransaction_(item,committedReceipts)&&!waiting[item.id]&&String(item.date).slice(0,7)===params.month);
    const usedIds = monthTransactions.map((item)=>item.businessId);
    const columns = businesses.filter((item)=>params.businessId==='ALL'?(isTrue_(item.active)||usedIds.indexOf(item.id)>=0):item.id===params.businessId).map((item)=>({businessId:item.id,nameTh:item.nameTh,nameEn:item.nameEn||''}));
    const columnIds = columns.map((item)=>item.businessId);
    const scoped = monthTransactions.filter((item)=>columnIds.indexOf(item.businessId)>=0);
    const categoryEntries = categoryAmounts_(scoped, context.receiptItems);
    const totals: ProfitLoss['totals'] = { income: [], expense: [], net: [] };
    columnIds.forEach((id)=>{const income=scoped.filter((x)=>x.businessId===id&&x.type==='income').reduce((s,x)=>s+Number(x.amount),0);const expense=scoped.filter((x)=>x.businessId===id&&x.type==='expense').reduce((s,x)=>s+Number(x.amount),0);totals.income.push(income);totals.expense.push(expense);totals.net.push(income-expense);});
    const categories = context.categories.filter((item)=>columnIds.indexOf(item.businessId)>=0);
    function rows(type: TransactionType): ProfitLossRow[]{return categories.filter((item)=>item.type===type).map((category): ProfitLossRow=>{const amounts=columnIds.map((id)=>id===category.businessId?categoryEntries.filter((x)=>x.businessId===id&&x.type===type&&x.categoryId===category.id).reduce((s,x)=>s+Number(x.amount),0):0);return{categoryId:category.id,businessId:category.businessId,nameTh:category.nameTh,nameEn:category.nameEn||'',amounts:amounts,ratios:amounts.map((amount,index)=>totals[type][index]?amount/totals[type][index]:0)};}).concat(unknownRow(type));}
    // Amounts the master rows above leave out (#96), so each column of the table adds up to its total. businessId '' marks it as every column's row;
    // its names are empty and the browser shows the dictionary text for an unnamed category.
    function unknownRow(type: TransactionType): ProfitLossRow[]{const amounts=columnIds.map((id)=>categoryEntries.filter((x)=>x.businessId===id&&x.type===type&&!categories.some((c)=>c.id===x.categoryId&&c.businessId===id&&c.type===type)).reduce((s,x)=>s+Number(x.amount),0));if(amounts.every((amount)=>amount===0))return[];return[{categoryId:'',businessId:'',nameTh:'',nameEn:'',amounts:amounts,ratios:amounts.map((amount,index)=>totals[type][index]?amount/totals[type][index]:0)}];}
    // Savings move money between cash and savings: they are not income or expense, so only these three rows show them.
    const savingsRows = context.savings || [];
    const monthSavings = (kind: SavingsKind) => columnIds.map((id) => savingsAmountSatang_(savingsRows, kind, (businessId) => businessId === id, params.month + '-01', params.month + '-31') / 100);
    const deposit = monthSavings('deposit');
    const withdraw = monthSavings('withdraw');
    const savings = { deposit: deposit, withdraw: withdraw, afterSavings: totals.net.map((net, index) => net - deposit[index] + withdraw[index]) };
    const monthNames=['มกราคม','กุมภาพันธ์','มีนาคม','เมษายน','พฤษภาคม','มิถุนายน','กรกฎาคม','สิงหาคม','กันยายน','ตุลาคม','พฤศจิกายน','ธันวาคม'];
    return { period:{month:params.month,label:monthNames[Number(params.month.slice(5))-1]+' '+params.month.slice(0,4)},columns:columns,income:rows('income'),expense:rows('expense'),totals:totals,savings:savings,byPayment:paymentBreakdown_(scoped) };
  });
}
