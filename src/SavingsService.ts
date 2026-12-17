// Savings goals and their passbooks (docs/25-savings-design.md). One sheet, savings, holds the goals and the deposit and
// withdrawal rows; amounts are satang integers. Goals are made and deleted by the owner only (K4); anyone may deposit or
// withdraw. Spreadsheets from before this feature have no savings sheet until runEnsureSchema adds it: reads then show no
// goals and writes ask for the schema update.

function savingsSheetExists_(): boolean {
  return !!dataSpreadsheet_().getSheetByName('savings');
}

function requireSavingsSheet_(): void {
  if (!savingsSheetExists_()) throw appError_('SCHEMA_UPDATE_REQUIRED', 'ต้องอัปเดตโครงสร้างข้อมูลก่อนบันทึก กรุณาติดต่อเจ้าของ');
}

function savingsNow_(): string {
  return Utilities.formatDate(new Date(), appTimezone_(), "yyyy-MM-dd'T'HH:mm:ssXXX");
}

function isRequestId_(value: unknown): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || ''));
}

function isSatangAmount_(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value < 100000000000;
}

function activeGoals_(rows: SavingsRow[]): SavingsRow[] {
  return rows.filter((row) => row.kind === 'goal' && row.status === 'active');
}

function goalBalanceSatang_(rows: SavingsRow[], goalId: string): number {
  return rows.reduce((sum, row) => {
    if (row.goalId !== goalId || row.status !== 'active') return sum;
    if (row.kind === 'deposit') return sum + Number(row.amountSatang);
    if (row.kind === 'withdraw') return sum - Number(row.amountSatang);
    return sum;
  }, 0);
}

// A row dated in the past must not take the passbook's running balance below zero on any date from then on (the
// passbook is ordered by date, so a total check alone could show a negative balance in the middle). The passbook is
// taken without the row skipId and with the rows added (a change of a row is its removal plus the changed row).
// Same-day rows all count before the balance is checked. Gives the first day below zero with the largest shortfall of
// any day, or null: putting that much back on or before that day makes every day fit.
function savingsShortfall_(rows: SavingsRow[], goalId: string, skipId: string, added: { date: string; amount: number }[]): { date: string; shortSatang: number } | null {
  const changes = rows.filter((row) => row.goalId === goalId && row.status === 'active' && row.id !== skipId && (row.kind === 'deposit' || row.kind === 'withdraw'))
    .map((row) => ({ date: row.date, amount: row.kind === 'deposit' ? Number(row.amountSatang) : -Number(row.amountSatang) }))
    .concat(added)
    .sort((left, right) => (left.date < right.date ? -1 : left.date > right.date ? 1 : 0));
  let balance = 0;
  let firstDate = '';
  let shortSatang = 0;
  changes.forEach((change, index) => {
    balance += change.amount;
    if (changes[index + 1] && changes[index + 1].date === change.date) return;
    if (balance >= 0) return;
    if (!firstDate) firstDate = change.date;
    shortSatang = Math.max(shortSatang, -balance);
  });
  return firstDate ? { date: firstDate, shortSatang: shortSatang } : null;
}

function withdrawalFits_(rows: SavingsRow[], goalId: string, date: string, amountSatang: number): boolean {
  return !savingsShortfall_(rows, goalId, '', [{ date: date, amount: -amountSatang }]);
}

function monthIndex_(dateString: string): number {
  return Number(dateString.slice(0, 4)) * 12 + Number(dateString.slice(5, 7)) - 1;
}

function savingsGoalSummary_(goal: SavingsRow, balanceSatang: number, today: string): SavingsGoalSummary {
  const target = goal.targetAmountSatang === '' ? null : Number(goal.targetAmountSatang);
  const dueDate = String(goal.dueDate || '');
  const overdue = !!dueDate && dueDate < today;
  const monthsLeft = dueDate && !overdue ? monthIndex_(dueDate) - monthIndex_(today) + 1 : null;
  const monthlyNeededSatang = monthsLeft && target !== null ? Math.ceil(Math.max(target - balanceSatang, 0) / monthsLeft) : null;
  return { id: goal.id, businessId: goal.businessId, name: goal.name, targetAmountSatang: target, dueDate: dueDate,
    sortOrder: Number(goal.sortOrder) || 0, balanceSatang: balanceSatang, monthsLeft: monthsLeft,
    monthlyNeededSatang: monthlyNeededSatang, overdue: overdue, updatedAt: goal.updatedAt };
}

function toSatang_(amount: unknown): number {
  return Math.round(Number(amount) * 100);
}

function savingsAmountSatang_(rows: SavingsRow[], kind: SavingsKind, inScope: (businessId: string) => boolean, from: string, to: string): number {
  return rows.filter((row) => row.kind === kind && row.status === 'active' && inScope(row.businessId) && row.date >= from && row.date <= to)
    .reduce((sum, row) => sum + Number(row.amountSatang), 0);
}

// Balances up to today (docs/25 25.6.1). `transactions` are the committed, non-waiting rows the screens already count.
// Rows of a deleted goal stay counted: its goal_close withdrawal brings the goal back to zero, so the money is in cash.
function savingsBalances_(transactions: TransactionRow[], rows: SavingsRow[], inScope: (businessId: string) => boolean, today: string): SavingsBalances {
  const opening = rows.filter((row) => row.kind === 'opening' && row.status === 'active' && inScope(row.businessId))
    .reduce((sum, row) => sum + (Number(row.amountSatang) || 0), 0);
  const flow = transactions.filter((item) => inScope(item.businessId) && item.date <= today)
    .reduce((sum, item) => sum + (item.type === 'income' ? 1 : -1) * toSatang_(item.amount), 0);
  const saved = savingsAmountSatang_(rows, 'deposit', inScope, '', today) - savingsAmountSatang_(rows, 'withdraw', inScope, '', today);
  const cash = opening + flow - saved;
  return { cashSatang: cash, savingsSatang: saved, totalAssetsSatang: cash + saved };
}

// K3: the opening cash of one business, kept in the savings row opening:<business_id>. Empty means 0.
function setOpeningCash(payload: SetOpeningCashPayload): ApiResponse<{ businessId: string }> {
  return apiCall_(function () {
    requireOwner_();
    payload = payload || {} as SetOpeningCashPayload;
    const amount = payload.amountSatang === null || payload.amountSatang === undefined ? 0 : payload.amountSatang;
    const business = readAll_('businesses').find((item) => item.id === payload.businessId);
    if (!business || !(amount === 0 || isSatangAmount_(amount))) throw appError_('VALIDATION_ERROR', 'ข้อมูลไม่ถูกต้อง');
    requireSavingsSheet_();
    return withMasterLock_(function () {
      const id = 'opening:' + business.id;
      const now = savingsNow_();
      if (readAll_('savings').some((row) => row.id === id)) updateRow_('savings', id, { amountSatang: amount, updatedAt: now, status: 'active' });
      else appendRow_('savings', { id: id, businessId: business.id, kind: 'opening', amountSatang: amount, createdBy: requireUser_().email, createdAt: now, updatedAt: now, status: 'active' });
      return { businessId: business.id };
    });
  });
}

function openingCashByBusiness_(savingsRows: SavingsRow[]): Record<string, number> {
  return savingsRows.filter((row) => row.kind === 'opening' && row.status === 'active')
    .reduce((result: Record<string, number>, row) => { result[row.businessId] = Number(row.amountSatang) || 0; return result; }, {});
}

function getSavings(params: SavingsParams): ApiResponse<SavingsData> {
  return apiCall_(function () {
    // One batchGet like home: reading the sheets one by one took about 5 s.
    const schemaReady = savingsSheetExists_();
    const context = readDashboardBatch_((['users', 'businesses', 'categories', 'receipts', 'transactions', 'settings'] as SheetName[])
      .concat(schemaReady ? ['savings'] : []), requireUser_);
    const user = context.user!;
    const businessId = String(params && params.businessId || 'ALL');
    const businesses = context.businesses.filter((business) => isTrue_(business.active));
    const businessOrder = businesses.sort((left, right) => Number(left.sortOrder) - Number(right.sortOrder)).map((business) => business.id);
    const shown = businessId === 'ALL' ? businessOrder : businessOrder.filter((id) => id === businessId);
    const rows = context.savings || [];
    const timezone = generalSettingsFrom_(context.settings!.reduce((result: SettingsMap, item) => { result[item.key] = item.value; return result; }, {})).timezone;
    const today = Utilities.formatDate(new Date(), timezone, 'yyyy-MM-dd');
    const goals = activeGoals_(rows).filter((goal) => shown.indexOf(goal.businessId) >= 0)
      .sort((left, right) => shown.indexOf(left.businessId) - shown.indexOf(right.businessId) || Number(left.sortOrder) - Number(right.sortOrder))
      .map((goal) => savingsGoalSummary_(goal, goalBalanceSatang_(rows, goal.id), today));
    const goalIds = goals.map((goal) => goal.id);
    const transactionsById: Record<string, TransactionRow> = {};
    context.transactions.forEach((item) => { if (item.status === 'active') transactionsById[item.id] = item; });
    const categoryNames: Record<string, string> = {};
    const categoryNamesEn: Record<string, string> = {};
    context.categories.forEach((category) => { categoryNames[category.id] = category.nameTh; categoryNamesEn[category.id] = String(category.nameEn || ''); });
    // Oldest first to carry each goal's running balance, then newest first for the passbook.
    const balances: Record<string, number> = {};
    const entries = rows.map((row, index) => ({ row: row, index: index }))
      .filter((item) => (item.row.kind === 'deposit' || item.row.kind === 'withdraw') && item.row.status === 'active' && goalIds.indexOf(item.row.goalId) >= 0)
      .sort((left, right) => (left.row.date < right.row.date ? -1 : left.row.date > right.row.date ? 1 : left.index - right.index))
      .map((item) => {
        const row = item.row;
        const amount = Number(row.amountSatang);
        balances[row.goalId] = (balances[row.goalId] || 0) + (row.kind === 'deposit' ? amount : -amount);
        const result: SavingsEntry = { id: row.id, goalId: row.goalId, kind: row.kind as 'deposit' | 'withdraw', date: row.date, amountSatang: amount, note: String(row.note || ''),
          source: row.source, createdBy: row.createdBy, createdAt: row.createdAt, updatedAt: row.updatedAt, canEdit: canEditSavingsEntry_(row, user), balanceAfterSatang: balances[row.goalId] };
        // 25.14.5: a spend withdrawal shows its expense (shop, else category) while the expense is there.
        const spentOn = row.source === 'spend' ? transactionsById[row.transactionId] : undefined;
        if (spentOn) { result.transactionId = spentOn.id; result.vendor = String(spentOn.vendor || '') || categoryNames[spentOn.categoryId] || ''; result.vendorEn = String(spentOn.vendor || '') || categoryNamesEn[spentOn.categoryId] || result.vendor; }
        return result;
      }).reverse();
    const committedReceipts = committedReceiptIdsFrom_(context.receipts);
    const allTransactions = context.transactions;
    const waiting = waitingInstallmentIds_(allTransactions, (item) => committedTransaction_(item, committedReceipts));
    const counted = allTransactions.filter((item) => committedTransaction_(item, committedReceipts) && !waiting[item.id]);
    const assets = savingsBalances_(counted, rows, (id) => businessId === 'ALL' || id === businessId, today);
    return { schemaReady: schemaReady, canManageGoals: user.role === 'owner', goals: goals, entries: entries,
      // The same savings total as home, so cash + savings = total assets even when an archived business still holds savings.
      totalSatang: assets.savingsSatang, cashSatang: assets.cashSatang, totalAssetsSatang: assets.totalAssetsSatang };
  });
}

function createSavingsGoal(payload: CreateSavingsGoalPayload): ApiResponse<{ id: string }> {
  return apiCall_(function () {
    const user = requireOwner_();
    payload = payload || {} as CreateSavingsGoalPayload;
    const name = String(payload.name || '').trim();
    const target = payload.targetAmountSatang === undefined || payload.targetAmountSatang === null ? '' : payload.targetAmountSatang;
    const dueDate = String(payload.dueDate || '');
    const business = readAll_('businesses').find((item) => item.id === payload.businessId && isTrue_(item.active));
    if (!isRequestId_(payload.requestId) || !name || name.length > 100 || !business || (target !== '' && !isSatangAmount_(target)) ||
        (dueDate && !isValidDateString_(dueDate))) throw appError_('VALIDATION_ERROR', 'ข้อมูลเป้าหมายไม่ถูกต้อง');
    requireSavingsSheet_();
    return withMasterLock_(function () {
      const rows = readAll_('savings');
      const existing = rows.find((row) => row.kind === 'goal' && row.requestId === payload.requestId);
      if (existing) return { id: existing.id };
      const sortOrder = activeGoals_(rows).filter((row) => row.businessId === business.id).reduce((max, row) => Math.max(max, Number(row.sortOrder) || 0), 0) + 1;
      const now = savingsNow_();
      const id = Utilities.getUuid();
      appendRow_('savings', { id: id, businessId: business.id, kind: 'goal', name: name, targetAmountSatang: target, dueDate: dueDate, sortOrder: sortOrder,
        requestId: payload.requestId, createdBy: user.email, createdAt: now, updatedAt: now, status: 'active' });
      return { id: id };
    });
  });
}

// A goal with money left is closed by first writing a withdrawal of the whole balance back to cash (source goal_close),
// so deleting a goal never makes money disappear. Both rows are written under one lock.
function deleteSavingsGoal(payload: DeleteSavingsGoalPayload): ApiResponse<{ id: string }> {
  return apiCall_(function () {
    const user = requireOwner_();
    requireSavingsSheet_();
    return withMasterLock_(function () {
      const rows = readAll_('savings');
      const goal = activeGoals_(rows).find((row) => row.id === String(payload && payload.id || ''));
      if (!goal) throw appError_('NOT_FOUND', 'ไม่พบเป้าหมายนี้');
      if (!payload.expectedUpdatedAt || goal.updatedAt !== payload.expectedUpdatedAt) throw appError_('CONFLICT', 'มีการแก้ไขจากที่อื่น กรุณาโหลดใหม่');
      const balance = goalBalanceSatang_(rows, goal.id);
      const now = savingsNow_();
      if (balance > 0) {
        appendRow_('savings', { id: Utilities.getUuid(), businessId: goal.businessId, kind: 'withdraw', goalId: goal.id,
          date: Utilities.formatDate(new Date(), appTimezone_(), 'yyyy-MM-dd'), amountSatang: balance, source: 'goal_close', note: 'ปิดเป้าหมาย',
          requestId: 'goal_close:' + goal.id, createdBy: user.email, createdAt: now, updatedAt: now, status: 'active' });
      }
      updateRow_('savings', goal.id, { status: 'deleted', updatedAt: now });
      return { id: goal.id };
    });
  });
}

function createSavingsEntry(payload: CreateSavingsEntryPayload): ApiResponse<{ id: string }> {
  return apiCall_(function () {
    const user = requireUser_();
    payload = payload || {} as CreateSavingsEntryPayload;
    const today = Utilities.formatDate(new Date(), appTimezone_(), 'yyyy-MM-dd');
    if (!isRequestId_(payload.requestId) || ['deposit', 'withdraw'].indexOf(payload.kind) < 0 || !isSatangAmount_(payload.amountSatang) ||
        !isValidDateString_(payload.date) || payload.date > today || String(payload.note || '').length > 500 ||
        (payload as { expenses?: unknown }).expenses !== undefined) {
      throw appError_('VALIDATION_ERROR', 'ข้อมูลไม่ถูกต้อง');
    }
    requireSavingsSheet_();
    return withMasterLock_(function () {
      const rows = readAll_('savings');
      const existing = rows.find((row) => (row.kind === 'deposit' || row.kind === 'withdraw') && row.requestId === payload.requestId);
      if (existing) return { id: existing.id };
      const goal = activeGoals_(rows).find((row) => row.id === payload.goalId);
      if (!goal) throw appError_('NOT_FOUND', 'ไม่พบเป้าหมายนี้');
      // The balance is read again under the lock, so two withdrawals at once cannot take it below zero.
      if (payload.kind === 'withdraw' && !withdrawalFits_(rows, goal.id, payload.date, payload.amountSatang)) throw appError_('INSUFFICIENT_SAVINGS', 'ยอดเงินออมไม่พอ');
      const now = savingsNow_();
      const id = Utilities.getUuid();
      appendRow_('savings', { id: id, businessId: goal.businessId, kind: payload.kind, goalId: goal.id, date: payload.date, amountSatang: payload.amountSatang,
        source: 'manual', note: String(payload.note || '').trim(), requestId: payload.requestId, createdBy: user.email, createdAt: now, updatedAt: now, status: 'active' });
      return { id: id };
    });
  });
}

// ---- Expenses paid from savings (P9-M7, docs/25 25.14). Withdrawn money is plain cash: an expense with ใช้เงินออม makes its
// own withdrawal (source spend). Link rows of M3 stay in old data only; no total reads them and nothing writes new ones. ----

function activeLinks_(rows: SavingsRow[]): SavingsRow[] {
  return rows.filter((row) => row.kind === 'link' && row.status === 'active');
}

// Q2/Q3: ใช้เงินออม is only for an expense of one business, not split into installments, with a goal of that business.
function requireSavingsGoalFor_(goalId: string, expense: { type: string; businessId: string; installmentMonths?: unknown; items?: { businessId?: string }[] }): SavingsRow {
  if (expense.type !== 'expense' || hasInstallments_(expense) ||
      (Array.isArray(expense.items) && expense.items.some((item) => item.businessId !== expense.businessId))) {
    throw appError_('VALIDATION_ERROR', 'ใช้เงินออมได้เฉพาะรายจ่ายของบัญชีเดียว');
  }
  requireSavingsSheet_();
  const goal = activeGoals_(readAll_('savings')).find((row) => row.id === goalId && row.businessId === expense.businessId);
  if (!goal) throw appError_('VALIDATION_ERROR', 'ไม่พบเป้าหมายนี้');
  return goal;
}

// What the goal can give on date without any later day of its passbook going below zero (the smallest end-of-day
// balance from that date on), leaving out the rows skipIds.
function savingsSpendable_(rows: SavingsRow[], goalId: string, date: string, skipIds: string[]): number {
  const changes = rows.filter((row) => row.goalId === goalId && row.status === 'active' && skipIds.indexOf(row.id) < 0 && (row.kind === 'deposit' || row.kind === 'withdraw'))
    .map((row) => ({ date: row.date, amount: row.kind === 'deposit' ? Number(row.amountSatang) : -Number(row.amountSatang) }))
    .sort((left, right) => (left.date < right.date ? -1 : left.date > right.date ? 1 : 0));
  let running = changes.filter((change) => change.date <= date).reduce((sum, change) => sum + change.amount, 0);
  let lowest = running;
  const later = changes.filter((change) => change.date > date);
  later.forEach((change, index) => {
    running += change.amount;
    if (later[index + 1] && later[index + 1].date === change.date) return;
    lowest = Math.min(lowest, running);
  });
  return Math.max(lowest, 0);
}

// The active spend withdrawals of an expense, by any of its transaction ids (a receipt edit may make the rows again).
function spendWithdrawals_(rows: SavingsRow[], transactionIds: string[]): SavingsRow[] {
  return rows.filter((row) => row.kind === 'withdraw' && row.source === 'spend' && row.status === 'active' && transactionIds.indexOf(row.transactionId) >= 0);
}

// Makes the expense's withdrawal match it (25.14.2-3), under the save's lock. goal: the chosen goal, null for none, or
// undefined when the save did not say (the current withdrawal's goal is kept). The withdrawal is min(expense, what the goal
// can give on the expense's date); the rest is cash. Withdrawals of a deleted goal are left alone (goal_close made it 0).
// oldTotalSatang: the expense's total before an edit. An edit that keeps the total, the date and the goal keeps the
// withdrawal as it is, even if the goal could now give more (25.14.3).
function syncSavingsSpend_(oldIds: string[], newIds: string[], goal: SavingsRow | null | undefined, oldTotalSatang?: number): void {
  const rows = readAll_('savings');
  const goals = activeGoals_(rows);
  const live = spendWithdrawals_(rows, oldIds.concat(newIds)).filter((row) => goals.some((item) => item.id === row.goalId));
  const transactions = readAll_('transactions').filter((item) => newIds.indexOf(item.id) >= 0 && item.status === 'active')
    .sort((left, right) => newIds.indexOf(left.id) - newIds.indexOf(right.id));
  let target = goal === undefined ? goals.find((item) => live.length > 0 && item.id === live[0].goalId) || null : goal;
  // Q2/Q3: an expense of one business, not in installments, with a goal of that business; else no withdrawal.
  if (target && (!transactions.length || transactions.some((item) => item.type !== 'expense' || item.businessId !== target!.businessId || isInstallment_(item) ||
      !(item.commitState === '' || item.commitState === 'committed')))) target = null;
  const first = transactions[0];
  const total = transactions.reduce((sum, item) => sum + toSatang_(item.amount), 0);
  if (target && live.length === 1 && live[0].goalId === target.id && live[0].date === first.date && oldTotalSatang === total) {
    // A receipt edit may make its rows again: the kept withdrawal moves to the new first row.
    if (live[0].transactionId !== first.id) updateRow_('savings', live[0].id, { transactionId: first.id, updatedAt: savingsNow_() });
    return;
  }
  const amount = target ? Math.min(total, savingsSpendable_(rows, target.id, first.date, live.map((row) => row.id))) : 0;
  if (target && amount > 0 && live.length === 1 && live[0].goalId === target.id && live[0].date === first.date && Number(live[0].amountSatang) === amount &&
      live[0].transactionId === first.id) return;
  const now = savingsNow_();
  updateRows_('savings', live.map((row) => ({ id: row.id, patch: { status: 'deleted' as const, updatedAt: now } })));
  if (!target || amount <= 0) return;
  const id = Utilities.getUuid();
  appendRow_('savings', { id: id, businessId: target.businessId, kind: 'withdraw', goalId: target.id, date: first.date, amountSatang: amount, source: 'spend', note: '',
    transactionId: first.id, requestId: 'spend:' + id, createdBy: first.createdBy, createdAt: now, updatedAt: now, status: 'active' });
}

// The transaction ids of the expense a row belongs to: its receipt's rows, or itself.
function expenseGroupIds_(transactions: TransactionRow[], id: string): string[] {
  const edited = transactions.find((item) => item.id === id);
  if (!edited) return [];
  return edited.receiptId ? transactions.filter((item) => item.receiptId === edited.receiptId).map((item) => item.id) : [edited.id];
}

// The goals the transaction form offers for ใช้เงินออม with their balance (the edited expense's own withdrawal added back),
// for the breakdown under the goals (25.14.2).
function getSavingsUsage(params: SavingsUsageParams): ApiResponse<SavingsUsage> {
  return apiCall_(function () {
    const transactionId = String(params && params.transactionId || '');
    if (!savingsSheetExists_()) { requireUser_(); return { goals: [], selectedGoalId: '' }; }
    const context = readDashboardBatch_((['users', 'businesses', 'savings'] as SheetName[]).concat(transactionId ? ['transactions'] : []), requireUser_);
    const rows = context.savings || [];
    const own = transactionId ? expenseGroupIds_(context.transactions, transactionId) : [];
    const spent = spendWithdrawals_(rows, own);
    const order = context.businesses.filter((business) => isTrue_(business.active))
      .sort((left, right) => Number(left.sortOrder) - Number(right.sortOrder)).map((business) => business.id);
    const goals = activeGoals_(rows).filter((goal) => order.indexOf(goal.businessId) >= 0)
      .sort((left, right) => order.indexOf(left.businessId) - order.indexOf(right.businessId) || Number(left.sortOrder) - Number(right.sortOrder))
      .map((goal) => ({ id: goal.id, businessId: goal.businessId, name: goal.name,
        availableSatang: goalBalanceSatang_(rows, goal.id) + spent.filter((row) => row.goalId === goal.id).reduce((sum, row) => sum + Number(row.amountSatang), 0) }));
    const selected = spent.find((row) => goals.some((goal) => goal.id === row.goalId));
    return { goals: goals, selectedGoalId: selected ? selected.goalId : '' };
  });
}

// ---- Editing and deleting passbook rows (P9-M6, docs/25 25.13; decisions M6-Q1..Q7 = A, 2026-12-14) ----

// ยอดเงินออมไม่พอ (ขาด ฿X ณ วันที่ DD/MM), in the app's currency (25.13.4).
function savingsShortfallError_(shortfall: { date: string; shortSatang: number }): AppError {
  const format = appGeneralSettings_().currencyFormat;
  const amount = shortfall.shortSatang / 100;
  const text = (Number.isInteger(amount) ? String(amount) : amount.toFixed(2)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return appError_('INSUFFICIENT_SAVINGS', 'ยอดเงินออมไม่พอ (ขาด ' + format.symbol + text + ' ณ วันที่ ' + shortfall.date.slice(8, 10) + '/' + shortfall.date.slice(5, 7) + ')');
}

// M6-Q1/Q6: deposits and withdrawals made by hand or with expenses; a member's own rows, the owner every row; auto rows
// (M4) are the owner's only; goal_close rows belong to deleting the goal.
function canEditSavingsEntry_(row: SavingsRow, user: { email: string; role: string }): boolean {
  if ((row.kind !== 'deposit' && row.kind !== 'withdraw') || row.source === 'goal_close') return false;
  if (user.role === 'owner') return true;
  return row.source !== 'auto' && row.createdBy === user.email;
}

// The row to change, checked in the order of 25.13.7: an editable kind, its goal still active (a deleted goal's rows
// were brought back to zero by goal_close), the user's right, then the version the screen had.
function savingsEntryToChange_(rows: SavingsRow[], id: string, expectedUpdatedAt: string, user: { email: string; role: string }): SavingsRow {
  const row = rows.find((item) => item.id === id && (item.kind === 'deposit' || item.kind === 'withdraw') && item.source !== 'goal_close' && item.status === 'active');
  if (!row) throw appError_('NOT_FOUND', 'ไม่พบรายการนี้');
  if (!activeGoals_(rows).some((goal) => goal.id === row.goalId)) throw appError_('NOT_FOUND', 'ไม่พบเป้าหมายนี้');
  if (!canEditSavingsEntry_(row, user)) throw appError_('UNAUTHORIZED', 'ไม่มีสิทธิ์เข้าใช้งาน');
  if (!expectedUpdatedAt || row.updatedAt !== expectedUpdatedAt) throw appError_('CONFLICT', 'มีการแก้ไขจากที่อื่น กรุณาโหลดใหม่');
  return row;
}

// M6-Q2/Q3: what a withdrawal's expenses used above keepSatang moves to cash links (withdraw_id empty) of the same goal
// and expense, newest links first. The expenses and their amounts stay; links never count in a total (25.3.2).
function moveSavingsLinksToCash_(rows: SavingsRow[], withdrawId: string, keepSatang: number, user: { email: string }): void {
  const own = activeLinks_(rows).filter((link) => link.withdrawId === withdrawId);
  let excess = own.reduce((sum, link) => sum + Number(link.amountSatang), 0) - keepSatang;
  if (excess <= 0) return;
  const now = savingsNow_();
  const dropped: SavingsRow[] = [];
  const added: RowPatch<SavingsRow>[] = [];
  const link = (from: SavingsRow, toWithdrawId: string, amount: number) => added.push({ id: Utilities.getUuid(), businessId: from.businessId, kind: 'link',
    goalId: from.goalId, date: from.date, amountSatang: amount, source: from.source, withdrawId: toWithdrawId, transactionId: from.transactionId,
    createdBy: user.email, createdAt: now, updatedAt: now, status: 'active' });
  own.slice().reverse().forEach((row) => {
    if (excess <= 0) return;
    const amount = Number(row.amountSatang);
    const cut = Math.min(amount, excess);
    dropped.push(row);
    if (cut < amount) link(row, withdrawId, amount - cut);
    link(row, '', cut);
    excess -= cut;
  });
  updateRows_('savings', dropped.map((row) => ({ id: row.id, patch: { status: 'deleted' as const, updatedAt: now } })));
  appendRows_('savings', added);
}

function updateSavingsEntry(payload: UpdateSavingsEntryPayload): ApiResponse<{ id: string }> {
  return apiCall_(function () {
    const user = requireUser_();
    payload = payload || {} as UpdateSavingsEntryPayload;
    const today = Utilities.formatDate(new Date(), appTimezone_(), 'yyyy-MM-dd');
    if (!isSatangAmount_(payload.amountSatang) || !isValidDateString_(payload.date) || payload.date > today || String(payload.note || '').length > 500) {
      throw appError_('VALIDATION_ERROR', 'ข้อมูลไม่ถูกต้อง');
    }
    requireSavingsSheet_();
    return withMasterLock_(function () {
      const rows = readAll_('savings');
      const row = savingsEntryToChange_(rows, String(payload.id || ''), String(payload.expectedUpdatedAt || ''), user);
      // 25.14.5: a spend withdrawal's amount and date are its expense's; they are changed there.
      if (row.source === 'spend' && (payload.amountSatang !== Number(row.amountSatang) || payload.date !== row.date)) {
        throw appError_('VALIDATION_ERROR', 'แก้ไขจำนวนเงินได้ที่รายการรายจ่าย');
      }
      const shortfall = savingsShortfall_(rows, row.goalId, row.id, [{ date: payload.date, amount: row.kind === 'deposit' ? payload.amountSatang : -payload.amountSatang }]);
      if (shortfall) throw savingsShortfallError_(shortfall);
      if (row.kind === 'withdraw') moveSavingsLinksToCash_(rows, row.id, payload.amountSatang, user);
      updateRow_('savings', row.id, { amountSatang: payload.amountSatang, date: payload.date, note: String(payload.note || '').trim(), updatedAt: savingsNow_() });
      return { id: row.id };
    });
  });
}

// A row already deleted gives success, so a resent request does not show an error (25.13.7).
function deleteSavingsEntry(payload: DeleteSavingsEntryPayload): ApiResponse<{ id: string }> {
  return apiCall_(function () {
    const user = requireUser_();
    payload = payload || {} as DeleteSavingsEntryPayload;
    requireSavingsSheet_();
    return withMasterLock_(function () {
      const rows = readAll_('savings');
      const id = String(payload.id || '');
      const gone = rows.find((item) => item.id === id && (item.kind === 'deposit' || item.kind === 'withdraw') && item.status === 'deleted');
      if (gone) {
        if (!canEditSavingsEntry_(gone, user)) throw appError_('UNAUTHORIZED', 'ไม่มีสิทธิ์เข้าใช้งาน');
        return { id: id };
      }
      const row = savingsEntryToChange_(rows, id, String(payload.expectedUpdatedAt || ''), user);
      if (row.kind === 'deposit') {
        const shortfall = savingsShortfall_(rows, row.goalId, row.id, []);
        if (shortfall) throw savingsShortfallError_(shortfall);
      } else {
        moveSavingsLinksToCash_(rows, row.id, 0, user);
      }
      updateRow_('savings', row.id, { status: 'deleted', updatedAt: savingsNow_() });
      return { id: row.id };
    });
  });
}
