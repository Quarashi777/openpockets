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

// A withdrawal dated in the past must not take the passbook's running balance below zero on any date from then on
// (the passbook is ordered by date, so a total check alone could show a negative balance in the middle).
function withdrawalFits_(rows: SavingsRow[], goalId: string, date: string, amountSatang: number): boolean {
  const changes = rows.filter((row) => row.goalId === goalId && row.status === 'active' && (row.kind === 'deposit' || row.kind === 'withdraw'))
    .map((row) => ({ date: row.date, amount: row.kind === 'deposit' ? Number(row.amountSatang) : -Number(row.amountSatang) }))
    .concat([{ date: date, amount: -amountSatang }])
    .sort((left, right) => (left.date < right.date ? -1 : left.date > right.date ? 1 : 0));
  let balance = 0;
  // Same-day rows all count before the balance is checked.
  return changes.every((change, index) => {
    balance += change.amount;
    return (changes[index + 1] && changes[index + 1].date === change.date) || balance >= 0;
  });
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
    context.categories.forEach((category) => { categoryNames[category.id] = category.nameTh; });
    const links = activeLinks_(rows).filter((link) => transactionsById[link.transactionId]);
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
          source: row.source, createdBy: row.createdBy, createdAt: row.createdAt, balanceAfterSatang: balances[row.goalId] };
        if (row.kind === 'withdraw') {
          const used = links.filter((link) => link.withdrawId === row.id);
          result.usedSatang = used.reduce((sum, link) => sum + Number(link.amountSatang), 0);
          result.expenses = used.map((link) => ({ transactionId: link.transactionId, date: transactionsById[link.transactionId].date,
            categoryName: categoryNames[transactionsById[link.transactionId].categoryId] || '', amountSatang: Number(link.amountSatang) }));
        }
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

// บันทึกเป็นรายจ่ายด้วย: the expenses of a withdrawal, checked like the transaction form's and adding up to no more than it.
function savingsExpenses_(payload: CreateSavingsEntryPayload, goal: SavingsRow): TransactionPayload[] {
  const expenses: TransactionPayload[] = (payload.expenses || []).map((line) => ({ requestId: line && line.requestId, businessId: goal.businessId, type: 'expense' as const,
    date: payload.date, amount: line && line.amount, categoryId: line && line.categoryId, vendor: String(line && line.vendor || '').slice(0, 200), inputMethod: 'manual' as const }));
  expenses.forEach((expense) => validateTransactionPayload_(expense));
  const total = expenses.reduce((sum, expense) => sum + toSatang_(expense.amount), 0);
  if (total > payload.amountSatang || expenses.some((expense, index) => expenses.findIndex((other) => other.requestId === expense.requestId) !== index)) {
    throw appError_('VALIDATION_ERROR', 'ยอดรายจ่ายรวมเกินยอดที่ถอน');
  }
  return expenses;
}

function createSavingsEntry(payload: CreateSavingsEntryPayload): ApiResponse<{ id: string }> {
  return apiCall_(function () {
    const user = requireUser_();
    payload = payload || {} as CreateSavingsEntryPayload;
    const today = Utilities.formatDate(new Date(), appTimezone_(), 'yyyy-MM-dd');
    if (!isRequestId_(payload.requestId) || ['deposit', 'withdraw'].indexOf(payload.kind) < 0 || !isSatangAmount_(payload.amountSatang) ||
        !isValidDateString_(payload.date) || payload.date > today || String(payload.note || '').length > 500 ||
        (payload.expenses !== undefined && (payload.kind !== 'withdraw' || !Array.isArray(payload.expenses) || !payload.expenses.length || payload.expenses.length > 20))) {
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
      const expenses = savingsExpenses_(payload, goal);
      if (payload.kind === 'withdraw' && !withdrawalFits_(rows, goal.id, payload.date, payload.amountSatang)) throw appError_('INSUFFICIENT_SAVINGS', 'ยอดเงินออมไม่พอ');
      const now = savingsNow_();
      const id = Utilities.getUuid();
      appendRow_('savings', { id: id, businessId: goal.businessId, kind: payload.kind, goalId: goal.id, date: payload.date, amountSatang: payload.amountSatang,
        source: expenses.length ? 'expense' : 'manual', note: String(payload.note || '').trim(), requestId: payload.requestId, createdBy: user.email, createdAt: now, updatedAt: now, status: 'active' });
      if (expenses.length) {
        const written = appendRows_('transactions', expenses.map((expense) => ({ id: Utilities.getUuid(), businessId: expense.businessId, type: expense.type, date: expense.date,
          amount: Number(expense.amount), categoryId: expense.categoryId, vendor: String(expense.vendor || '').trim(), note: '', paymentMethod: '' as const,
          inputMethod: expense.inputMethod, receiptFileId: '', receiptUrl: '', createdBy: user.email, createdAt: now, updatedAt: now, aiConfidence: '' as const, aiModel: '',
          status: 'active' as const, requestId: expense.requestId, commitState: 'committed' as const, hasLineItems: false })));
        appendRows_('savings', written.map((expense) => ({ id: Utilities.getUuid(), businessId: goal.businessId, kind: 'link' as const, goalId: goal.id, date: payload.date,
          amountSatang: toSatang_(expense.amount), source: 'expense' as const, withdrawId: id, transactionId: expense.id, createdBy: user.email, createdAt: now, updatedAt: now, status: 'active' as const })));
      }
      return { id: id };
    });
  });
}

// ---- Expenses paid from savings (P9-M3, docs/25 25.5). Link rows only show where withdrawn money went: no total reads them. ----

function activeLinks_(rows: SavingsRow[]): SavingsRow[] {
  return rows.filter((row) => row.kind === 'link' && row.status === 'active');
}

// What each withdrawal of the goal has not been used for yet, oldest first. Links of ignoredTransactionIds (the expense
// being saved again) do not count as used.
function unusedWithdrawals_(rows: SavingsRow[], goalId: string, ignoredTransactionIds: string[]): { id: string; leftSatang: number }[] {
  const used: Record<string, number> = {};
  activeLinks_(rows).forEach((row) => {
    if (row.withdrawId && ignoredTransactionIds.indexOf(row.transactionId) < 0) used[row.withdrawId] = (used[row.withdrawId] || 0) + Number(row.amountSatang);
  });
  return rows.map((row, index) => ({ row: row, index: index }))
    .filter((item) => item.row.kind === 'withdraw' && item.row.status === 'active' && item.row.goalId === goalId)
    .sort((left, right) => (left.row.date < right.row.date ? -1 : left.row.date > right.row.date ? 1 : left.index - right.index))
    .map((item) => ({ id: item.row.id, leftSatang: Math.max(Number(item.row.amountSatang) - (used[item.row.id] || 0), 0) }))
    .filter((item) => item.leftSatang > 0);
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

// Makes the links of saved expenses again (run under the save's lock): links of expenses no longer active are deleted.
// An expense already linked only to this goal keeps its withdrawals: unchanged links stay as they are, and a new amount
// is spread over the same withdrawals (up to what each has left) with the rest as cash; it never moves to another
// withdrawal. Otherwise its old links are deleted and, with a goal, it uses the goal's withdrawals oldest first. Q1: the
// part above them is paid in cash and kept as a link to no withdrawal, so the passbook never shows more used than
// withdrawn and an edit still knows the goal.
function relinkSavings_(transactionIds: string[], goal: SavingsRow | null, user: { email: string }): void {
  const transactions = readAll_('transactions');
  const rows = readAll_('savings');
  const active: Record<string, TransactionRow> = {};
  transactions.forEach((item) => { if (item.status === 'active') active[item.id] = item; });
  const current = activeLinks_(rows);
  const own = (id: string) => current.filter((row) => row.transactionId === id);
  const kept = transactionIds.filter((id) => goal && active[id] && own(id).length > 0 && own(id).every((row) => row.goalId === goal.id));
  const dropped = current.filter((row) => (transactionIds.indexOf(row.transactionId) >= 0 && kept.indexOf(row.transactionId) < 0) || !active[row.transactionId]);
  const now = savingsNow_();
  const links: RowPatch<SavingsRow>[] = [];
  const link = (expense: TransactionRow, withdrawId: string, amount: number) => links.push({ id: Utilities.getUuid(), businessId: expense.businessId, kind: 'link',
    goalId: goal ? goal.id : '', date: expense.date, amountSatang: amount, source: 'manual', withdrawId: withdrawId, transactionId: expense.id,
    createdBy: user.email, createdAt: now, updatedAt: now, status: 'active' });
  if (goal && kept.length) {
    const amounts: Record<string, number> = {};
    rows.forEach((row) => { if (row.kind === 'withdraw' && row.status === 'active') amounts[row.id] = Number(row.amountSatang); });
    const used: Record<string, number> = {};
    current.forEach((row) => { if (row.withdrawId) used[row.withdrawId] = (used[row.withdrawId] || 0) + Number(row.amountSatang); });
    kept.forEach((id) => {
      const old = own(id);
      let rest = toSatang_(active[id].amount);
      const parts: { withdrawId: string; amount: number }[] = [];
      old.filter((row) => row.withdrawId).forEach((row) => {
        // What this expense may use of the withdrawal: its own link plus what nothing else uses.
        const room = Number(row.amountSatang) + Math.max((amounts[row.withdrawId] || 0) - (used[row.withdrawId] || 0), 0);
        const part = Math.min(rest, room);
        if (part > 0) parts.push({ withdrawId: row.withdrawId, amount: part });
        used[row.withdrawId] = (used[row.withdrawId] || 0) - Number(row.amountSatang) + part;
        rest -= part;
      });
      if (rest > 0) parts.push({ withdrawId: '', amount: rest });
      const same = parts.length === old.length && parts.every((part, index) => part.withdrawId === old[index].withdrawId && part.amount === Number(old[index].amountSatang));
      if (same) return;
      old.forEach((row) => dropped.push(row));
      parts.forEach((part) => link(active[id], part.withdrawId, part.amount));
    });
  }
  updateRows_('savings', dropped.map((row) => ({ id: row.id, patch: { status: 'deleted' as const, updatedAt: now } })));
  if (!goal) return;
  // Kept expenses count with their new links, so the others do not use the same money twice.
  const moved = links.filter((row) => row.withdrawId).reduce((sum: Record<string, number>, row) => { sum[row.withdrawId!] = (sum[row.withdrawId!] || 0) + Number(row.amountSatang); return sum; }, {});
  dropped.filter((row) => kept.indexOf(row.transactionId) >= 0 && row.withdrawId).forEach((row) => { moved[row.withdrawId] = (moved[row.withdrawId] || 0) - Number(row.amountSatang); });
  const left = unusedWithdrawals_(rows, goal.id, dropped.map((row) => row.transactionId).filter((id) => kept.indexOf(id) < 0))
    .map((item) => ({ id: item.id, leftSatang: item.leftSatang - (moved[item.id] || 0) })).filter((item) => item.leftSatang > 0);
  transactionIds.filter((id) => active[id] && kept.indexOf(id) < 0).forEach((id) => {
    let rest = toSatang_(active[id].amount);
    left.forEach((withdrawal) => {
      const part = Math.min(rest, withdrawal.leftSatang);
      if (part <= 0) return;
      link(active[id], withdrawal.id, part);
      withdrawal.leftSatang -= part;
      rest -= part;
    });
    if (rest > 0) link(active[id], '', rest);
  });
  appendRows_('savings', links);
}

// The goals the transaction form offers for ใช้เงินออม, with what their withdrawals have left, to warn before saving (Q1).
function getSavingsUsage(params: SavingsUsageParams): ApiResponse<SavingsUsage> {
  return apiCall_(function () {
    const transactionId = String(params && params.transactionId || '');
    if (!savingsSheetExists_()) { requireUser_(); return { goals: [], selectedGoalId: '' }; }
    const context = readDashboardBatch_((['users', 'businesses', 'savings'] as SheetName[]).concat(transactionId ? ['transactions'] : []), requireUser_);
    const rows = context.savings || [];
    const edited = transactionId ? context.transactions.find((item) => item.id === transactionId) : null;
    const own = !edited ? [] : edited.receiptId ? context.transactions.filter((item) => item.receiptId === edited.receiptId).map((item) => item.id) : [edited.id];
    const order = context.businesses.filter((business) => isTrue_(business.active))
      .sort((left, right) => Number(left.sortOrder) - Number(right.sortOrder)).map((business) => business.id);
    const goals = activeGoals_(rows).filter((goal) => order.indexOf(goal.businessId) >= 0)
      .sort((left, right) => order.indexOf(left.businessId) - order.indexOf(right.businessId) || Number(left.sortOrder) - Number(right.sortOrder))
      .map((goal) => ({ id: goal.id, businessId: goal.businessId, name: goal.name,
        availableSatang: unusedWithdrawals_(rows, goal.id, own).reduce((sum, item) => sum + item.leftSatang, 0) }));
    const selected = activeLinks_(rows).find((row) => own.indexOf(row.transactionId) >= 0);
    return { goals: goals, selectedGoalId: selected ? selected.goalId : '' };
  });
}
