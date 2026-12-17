// The เงินออม screen (docs/25-savings-design.md 25.7): goal cards, each goal's passbook, the deposit/withdraw form and
// the goal form. Everything is built here from t() so the words stay in the i18n dictionaries.

interface SavingsViewState {
  data: SavingsData | null;
  view: 'list' | 'entry' | 'goal' | 'passbook';
  goalId: string;
  entryKind: 'deposit' | 'withdraw';
  /** Where the entry form returns to. */
  returnTo: 'list' | 'passbook';
  requestId: string;
  goalBusinessId: string;
  confirmDelete: boolean;
  saving: boolean;
  error: string;
  /** P9-M6: the passbook row the entry form edits, or '' for a new row; confirmEntryDelete shows the delete question. */
  editId: string;
  confirmEntryDelete: boolean;
}

var savingsState: SavingsViewState = { data: null, view: 'list', goalId: '', entryKind: 'deposit', returnTo: 'list', requestId: '', goalBusinessId: '', confirmDelete: false, saving: false, error: '', editId: '', confirmEntryDelete: false };
var SAVINGS_LAST_GOAL_KEY = 'savings.lastGoalId';

// The goal the entry form starts on: the one asked for, else the last one used, else the first in order.
function savingsDefaultGoalId(goals: SavingsGoalSummary[], wanted: string, lastUsed: string) {
  if (goals.some(function (goal) { return goal.id === wanted; })) return wanted;
  if (goals.some(function (goal) { return goal.id === lastUsed; })) return lastUsed;
  return goals.length ? goals[0].id : '';
}

// The typed amount in satang, or null when it is not a positive amount with at most the currency's decimals.
function savingsAmountToSatang(text: string, decimals: number) {
  const value = String(text || '').trim();
  if (!(decimals ? /^\d+(?:\.\d{1,2})?$/ : /^\d+$/).test(value)) return null;
  const satang = Math.round(Number(value) * 100);
  return satang > 0 && satang < 100000000000 ? satang : null;
}

// Percent reached (whole number, may pass 100) and the bar's width (0-100), or null without a target.
function savingsProgress(goal: SavingsGoalSummary) {
  if (!goal.targetAmountSatang) return null;
  const ratio = goal.balanceSatang / goal.targetAmountSatang;
  return { pct: Math.floor(ratio * 100), width: Math.max(0, Math.min(100, ratio * 100)) };
}

function savingsMoney(satang: number) { return formatMoney(satang / 100); }

function savingsElement(tag: string, className?: string, text?: string) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function savingsButton(text: string, className: string, onClick: () => void) {
  const button = savingsElement('button', className, text) as HTMLButtonElement;
  button.type = 'button';
  button.addEventListener('click', onClick);
  return button;
}

function savingsLastGoal() { try { return localStorage.getItem(SAVINGS_LAST_GOAL_KEY) || ''; } catch (error) { return ''; } }
function rememberSavingsGoal(id: string) { try { localStorage.setItem(SAVINGS_LAST_GOAL_KEY, id); } catch (error) { /* private mode */ } }

function savingsBusinessName(id: string) {
  const business = bootstrapData!.businesses.find(function (item) { return item.id === id; });
  return business ? localName(business.nameTh, business.nameEn) : id;
}

function savingsGoal(id: string) {
  return savingsState.data ? savingsState.data.goals.find(function (goal) { return goal.id === id; }) || null : null;
}

async function loadSavings() {
  const businessId = appState.businessId;
  setStatus('loading', t('savings.loading'));
  const result = await apiRequest('getSavings', [{ businessId: businessId }]);
  if (appState.screen !== 'savings' || appState.businessId !== businessId) return;
  if (!result.ok) { setStatus('error', result.error.message); return; }
  setStatus('', '');
  savingsState.data = result.data;
  if ((savingsState.view === 'passbook' || savingsState.view === 'entry') && !savingsGoal(savingsState.goalId)) savingsState.view = 'list';
  if (savingsState.view === 'entry' && savingsState.editId && !savingsEditedEntry()) savingsState.view = 'passbook';
  renderSavings();
}

function showSavingsList() { savingsState.view = 'list'; savingsState.confirmDelete = false; savingsState.error = ''; renderSavings(); }
function showSavingsPassbook(goalId: string) { savingsState.view = 'passbook'; savingsState.goalId = goalId; savingsState.confirmDelete = false; savingsState.error = ''; renderSavings(); }

function showSavingsEntryForm(kind: 'deposit' | 'withdraw', goalId: string, returnTo: 'list' | 'passbook') {
  const goals = savingsState.data ? savingsState.data.goals : [];
  savingsState.view = 'entry'; savingsState.entryKind = kind; savingsState.returnTo = returnTo; savingsState.error = ''; savingsState.saving = false;
  savingsState.goalId = savingsDefaultGoalId(goals, goalId, savingsLastGoal());
  savingsState.requestId = crypto.randomUUID();
  savingsState.editId = ''; savingsState.confirmEntryDelete = false;
  renderSavings();
}

// 25.13.6: the entry form as แก้ไขรายการ, with the row's amount, date and reason; kind and goal stay as they are.
function showSavingsEntryEdit(item: SavingsEntry) {
  savingsState.view = 'entry'; savingsState.entryKind = item.kind; savingsState.goalId = item.goalId; savingsState.returnTo = 'passbook';
  savingsState.error = ''; savingsState.saving = false; savingsState.editId = item.id; savingsState.confirmEntryDelete = false;
  renderSavings();
}

function savingsEditedEntry() {
  const id = savingsState.editId;
  return id && savingsState.data ? savingsState.data.entries.find(function (item) { return item.id === id; }) || null : null;
}

// The amount as the form shows it: whole units without decimals, else the currency's decimals.
function savingsAmountText(satang: number) {
  const amount = satang / 100;
  return Number.isInteger(amount) ? String(amount) : amount.toFixed(appCurrency().decimals);
}

function showSavingsGoalForm() {
  savingsState.view = 'goal'; savingsState.error = ''; savingsState.saving = false; savingsState.requestId = crypto.randomUUID();
  savingsState.goalBusinessId = bootstrapData!.businesses.some(function (item) { return item.id === appState.businessId; }) ? appState.businessId : (bootstrapData!.businesses[0] ? bootstrapData!.businesses[0].id : '');
  renderSavings();
}

// Home (K8): cash on hand and savings up to today, then the period's deposits less withdrawals (docs/25 25.6.2).
function renderDashboardBalances(data: Dashboard) {
  const box = document.getElementById('dashboard-balances');
  if (!box) return;
  box.textContent = '';
  box.hidden = !data.balances;
  if (!data.balances) return;
  const item = function (id: string, label: string, satang: number) {
    const span = savingsElement('span', 'dashboard-balance');
    span.id = id;
    span.append(savingsElement('span', '', label), savingsElement('strong', '', savingsMoney(satang)));
    return span;
  };
  box.append(item('balance-cash', t('savings.cash'), data.balances.cashSatang), item('balance-savings', t('savings.total'), data.balances.savingsSatang),
    savingsElement('small', 'dashboard-period-savings', t('savings.periodNet', { amount: savingsMoney(data.periodSavingsSatang) })));
}

function renderSavings() {
  const root = document.getElementById('savings-screen')!;
  // Read what was typed before the screen is cleared, so a chip press (ออม/ถอน, goal) keeps it.
  const kept = document.getElementById('savings-entry-form') ? {
    amount: (document.getElementById('savings-amount') as HTMLInputElement).value,
    date: (document.getElementById('savings-date') as HTMLInputElement).value,
    note: (document.getElementById('savings-note') as HTMLInputElement).value
  } : null;
  root.textContent = '';
  const data = savingsState.data;
  if (!data) return;
  if (!data.schemaReady) { root.appendChild(savingsElement('p', 'panel savings-notice', t(data.canManageGoals ? 'savings.schemaRequiredOwner' : 'savings.schemaRequired'))); return; }
  if (savingsState.view === 'entry') root.appendChild(renderSavingsEntryForm(data, kept));
  else if (savingsState.view === 'goal') root.appendChild(renderSavingsGoalForm());
  else if (savingsState.view === 'passbook' && savingsGoal(savingsState.goalId)) root.appendChild(renderSavingsPassbook(data, savingsGoal(savingsState.goalId)!));
  else root.appendChild(renderSavingsList(data));
}

function renderSavingsList(data: SavingsData) {
  const wrap = savingsElement('div', 'savings-list');
  const summary = savingsElement('div', 'summary-strip savings-summary');
  const total = savingsElement('article');
  total.append(savingsElement('span', '', t('savings.total')), savingsElement('strong', '', savingsMoney(data.totalSatang)));
  total.id = 'savings-total';
  const cash = savingsElement('article');
  cash.id = 'savings-cash';
  cash.append(savingsElement('span', '', t('savings.cash')), savingsElement('strong', '', savingsMoney(data.cashSatang)));
  const assets = savingsElement('article');
  assets.id = 'savings-total-assets';
  assets.append(savingsElement('span', '', t('savings.totalAssets')), savingsElement('strong', '', savingsMoney(data.totalAssetsSatang)));
  summary.append(cash, total, assets);
  wrap.appendChild(summary);
  const panel = savingsElement('section', 'panel');
  const heading = savingsElement('div', 'savings-heading');
  heading.appendChild(savingsElement('h1', 'screen-heading', t('savings.goals')));
  if (data.canManageGoals) {
    const add = savingsButton('＋ ' + t('savings.newGoal'), 'primary-action', showSavingsGoalForm);
    add.id = 'savings-new-goal';
    heading.appendChild(add);
  }
  panel.appendChild(heading);
  if (!data.goals.length) panel.appendChild(savingsElement('p', 'recent-empty', t(data.canManageGoals ? 'savings.noGoals' : 'savings.noGoalsMember')));
  let lastBusiness = '';
  data.goals.forEach(function (goal) {
    if (appState.businessId === 'ALL' && goal.businessId !== lastBusiness) {
      lastBusiness = goal.businessId;
      panel.appendChild(savingsElement('h2', 'savings-business-heading', savingsBusinessName(goal.businessId)));
    }
    panel.appendChild(renderSavingsGoalCard(goal, true));
  });
  wrap.appendChild(panel);
  return wrap;
}

function renderSavingsGoalCard(goal: SavingsGoalSummary, openable: boolean) {
  const card = savingsElement('article', 'savings-goal-card');
  card.dataset.goalId = goal.id;
  const top = savingsElement(openable ? 'button' : 'div', 'savings-goal-open');
  if (openable) { (top as HTMLButtonElement).type = 'button'; top.addEventListener('click', function () { showSavingsPassbook(goal.id); }); }
  top.appendChild(savingsElement('strong', 'savings-goal-name', goal.name));
  const progress = savingsProgress(goal);
  if (progress) {
    top.appendChild(savingsElement('span', 'savings-goal-amount', savingsMoney(goal.balanceSatang) + ' / ' + savingsMoney(goal.targetAmountSatang!)));
    top.appendChild(savingsElement('span', 'savings-goal-pct', t('savings.achieved', { pct: progress.pct })));
    const bar = savingsElement('div', 'savings-progress');
    bar.setAttribute('role', 'progressbar'); bar.setAttribute('aria-valuemin', '0'); bar.setAttribute('aria-valuemax', '100'); bar.setAttribute('aria-valuenow', String(Math.round(progress.width)));
    const fill = savingsElement('span'); fill.style.width = progress.width + '%';
    bar.appendChild(fill);
    top.appendChild(bar);
  } else {
    top.appendChild(savingsElement('span', 'savings-goal-amount', t('savings.saved', { amount: savingsMoney(goal.balanceSatang) })));
  }
  if (goal.overdue) top.appendChild(savingsElement('small', 'savings-goal-due overdue', t('savings.overdue')));
  else if (goal.monthsLeft) {
    const due = [t('savings.monthsLeft', { months: goal.monthsLeft })];
    if (goal.monthlyNeededSatang !== null) due.push(t('savings.monthlyNeeded', { amount: savingsMoney(goal.monthlyNeededSatang) }));
    top.appendChild(savingsElement('small', 'savings-goal-due', due.join(' · ')));
  }
  card.appendChild(top);
  const actions = savingsElement('div', 'savings-goal-actions');
  const returnTo = openable ? 'list' : 'passbook';
  actions.append(
    savingsButton(t('savings.deposit'), 'savings-deposit', function () { showSavingsEntryForm('deposit', goal.id, returnTo); }),
    savingsButton(t('savings.withdraw'), 'savings-withdraw', function () { showSavingsEntryForm('withdraw', goal.id, returnTo); }),
    savingsButton(t('savings.spend'), 'savings-spend', function () { openSavingsSpend(goal); })
  );
  card.appendChild(actions);
  return card;
}

function renderSavingsPassbook(data: SavingsData, goal: SavingsGoalSummary) {
  const panel = savingsElement('section', 'panel savings-passbook');
  panel.appendChild(savingsButton('‹ ' + t('savings.back'), 'savings-back', showSavingsList));
  panel.appendChild(renderSavingsGoalCard(goal, false));
  panel.appendChild(savingsElement('h2', '', t('savings.passbook')));
  const entries = data.entries.filter(function (item) { return item.goalId === goal.id; });
  if (!entries.length) panel.appendChild(savingsElement('p', 'recent-empty', t('savings.noEntries')));
  const list = savingsElement('div', 'savings-entries');
  entries.forEach(function (item) {
    const row = savingsElement('div', 'savings-entry ' + item.kind + (item.canEdit ? ' editable' : ''));
    row.dataset.entryId = item.id;
    // Rows this user may change open the edit form; the others do nothing when pressed (25.13.6).
    if (item.canEdit) {
      row.setAttribute('role', 'button'); row.tabIndex = 0;
      row.addEventListener('click', function () { showSavingsEntryEdit(item); });
      row.addEventListener('keydown', function (event) { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); showSavingsEntryEdit(item); } });
    }
    const detail = savingsElement('div', 'savings-entry-detail');
    const title = savingsElement('span', 'savings-entry-kind', t(item.kind === 'deposit' ? 'savings.deposit' : 'savings.withdraw'));
    if (item.source === 'auto') title.appendChild(savingsElement('small', 'savings-badge', t('savings.auto')));
    if (item.source === 'goal_close') title.appendChild(savingsElement('small', 'savings-badge', t('savings.returnedToCash')));
    // Its own word, not the ใช้จ่าย button's: next to Withdraw, "Spend" read as one label (Withdraw (Spend)).
    if (item.source === 'spend') title.appendChild(savingsElement('small', 'savings-badge', t('savings.spendBadge')));
    detail.append(title, savingsElement('small', 'muted', [displayDate(item.date), localName(item.vendor, item.vendorEn), item.note].filter(Boolean).join(' · ')));
    const amounts = savingsElement('div', 'savings-entry-amounts');
    amounts.append(savingsElement('span', 'amount ' + (item.kind === 'deposit' ? 'income' : 'expense'), (item.kind === 'deposit' ? '+' : '−') + savingsMoney(item.amountSatang)),
      savingsElement('small', 'muted', t('savings.balance') + ' ' + savingsMoney(item.balanceAfterSatang)));
    row.append(detail, amounts);
    list.appendChild(row);
  });
  panel.appendChild(list);
  if (data.canManageGoals) panel.appendChild(renderSavingsDelete(goal));
  return panel;
}

function renderSavingsDelete(goal: SavingsGoalSummary) {
  const box = savingsElement('div', 'savings-delete');
  if (!savingsState.confirmDelete) {
    box.appendChild(savingsButton(t('savings.deleteGoal'), 'danger danger-button', function () { savingsState.confirmDelete = true; renderSavings(); }));
    return box;
  }
  box.appendChild(savingsElement('p', 'savings-delete-confirm', goal.balanceSatang > 0 ? t('savings.deleteConfirm', { amount: savingsMoney(goal.balanceSatang) }) : t('savings.deleteConfirmEmpty')));
  if (savingsState.error) box.appendChild(savingsElement('p', 'form-error savings-error', savingsState.error));
  const actions = savingsElement('div', 'form-actions');
  const confirm = savingsButton(t('savings.deleteGoal'), 'danger danger-button', async function () {
    confirm.disabled = true;
    const result = await apiRequest('deleteSavingsGoal', [{ id: goal.id, expectedUpdatedAt: goal.updatedAt }]);
    if (!result.ok) { savingsState.error = result.error.message; renderSavings(); return; }
    savingsState.confirmDelete = false; savingsState.view = 'list';
    await loadSavings();
  });
  confirm.id = 'savings-delete-confirm';
  actions.append(savingsButton(t('savings.cancel'), '', function () { savingsState.confirmDelete = false; savingsState.error = ''; renderSavings(); }), confirm);
  box.appendChild(actions);
  return box;
}

function savingsChips(name: string, options: { value: string; label: string }[], selected: string, onSelect: (value: string) => void) {
  const group = savingsElement('div', 'choice-chips');
  group.setAttribute('role', 'group'); group.dataset.field = name;
  options.forEach(function (option) {
    const chip = savingsButton(option.label, 'choice-chip', function () { onSelect(option.value); });
    chip.dataset.value = option.value;
    chip.setAttribute('aria-pressed', String(option.value === selected));
    group.appendChild(chip);
  });
  return group;
}

function savingsField(label: string, control: HTMLElement) {
  const field = savingsElement('label', 'savings-field');
  field.appendChild(savingsElement('span', 'field-label', label));
  field.appendChild(control);
  return field;
}

function savingsInput(id: string, type: string, value: string) {
  const input = document.createElement('input');
  input.id = id; input.type = type; input.value = value;
  return input;
}

function renderSavingsEntryForm(data: SavingsData, typed: { amount: string; date: string; note: string } | null) {
  const form = savingsElement('form', 'panel savings-form') as HTMLFormElement;
  form.id = 'savings-entry-form'; form.noValidate = true;
  const edited = savingsEditedEntry();
  form.appendChild(savingsElement('h1', 'screen-heading', edited ? t('savings.editEntry') : t(savingsState.entryKind === 'deposit' ? 'savings.deposit' : 'savings.withdraw')));
  const kept = typed || (edited ? { amount: savingsAmountText(edited.amountSatang), date: edited.date, note: edited.note } : { amount: '', date: todayInAppTimezone(), note: '' });
  const kindChips = savingsChips('kind', [{ value: 'deposit', label: t('savings.deposit') }, { value: 'withdraw', label: t('savings.withdraw') }], savingsState.entryKind,
    function (value) { savingsState.entryKind = value as 'deposit' | 'withdraw'; renderSavings(); });
  form.appendChild(kindChips);
  let goalChips: HTMLElement | null = null;
  if (data.goals.length > 1) {
    form.appendChild(savingsElement('span', 'field-label', t('savings.goals')));
    goalChips = savingsChips('goal', data.goals.map(function (goal) {
      return { value: goal.id, label: (appState.businessId === 'ALL' && bootstrapData!.businesses.length > 1 ? savingsBusinessName(goal.businessId) + ' · ' : '') + goal.name };
    }), savingsState.goalId, function (value) { savingsState.goalId = value; renderSavings(); });
    form.appendChild(goalChips);
  }
  // An edit keeps the kind and the goal (to change them, delete the row and make it again).
  // 25.14.5: a spend withdrawal's amount and date are its expense's, changed from the expense.
  const spend = !!edited && edited.source === 'spend';
  if (edited) [kindChips, goalChips].forEach(function (group) { if (group) Array.from(group.querySelectorAll('button')).forEach(function (chip) { (chip as HTMLButtonElement).disabled = true; }); });
  const goal = savingsGoal(savingsState.goalId);
  if (goal) form.appendChild(savingsElement('small', 'muted savings-goal-balance', goal.name + ' · ' + t('savings.balance') + ' ' + savingsMoney(goal.balanceSatang)));
  const amount = savingsInput('savings-amount', 'number', kept.amount);
  const currency = appCurrency();
  amount.inputMode = currency.decimals ? 'decimal' : 'numeric'; amount.step = currency.decimals ? '0.01' : '1'; amount.min = '0'; amount.required = true;
  form.appendChild(savingsField(t('savings.amount') + ' (' + appCurrencyUnit() + ')', amount));
  const date = savingsInput('savings-date', 'date', kept.date);
  date.max = todayInAppTimezone();
  // The same chips as the transaction form: the one matching the date is pressed, typing another date clears both.
  const dateRow = savingsElement('div', 'date-choice');
  const chips = savingsElement('div', 'choice-chips');
  chips.setAttribute('role', 'group'); chips.setAttribute('aria-label', t('savings.date'));
  const todayChip = savingsButton(t('savings.today'), 'choice-chip savings-date-today', function () { date.value = todayInAppTimezone(); markDate(); });
  const yesterdayChip = savingsButton(t('savings.yesterday'), 'choice-chip savings-date-yesterday', function () { date.value = yesterdayOf(todayInAppTimezone()); markDate(); });
  function markDate() {
    const today = todayInAppTimezone();
    todayChip.setAttribute('aria-pressed', String(date.value === today));
    yesterdayChip.setAttribute('aria-pressed', String(date.value === yesterdayOf(today)));
  }
  date.addEventListener('input', markDate); date.addEventListener('change', markDate);
  chips.append(todayChip, yesterdayChip);
  dateRow.append(chips, date);
  markDate();
  form.appendChild(savingsField(t('savings.date'), dateRow));
  if (spend) {
    amount.disabled = true; date.disabled = true; todayChip.disabled = true; yesterdayChip.disabled = true;
    const box = savingsElement('div', 'savings-spend-note');
    box.appendChild(savingsElement('small', 'muted', t('savings.spendEditHint')));
    if (edited!.transactionId) {
      const open = savingsButton(t('savings.openExpense'), 'secondary-button', function () { openSavingsSpendExpense(edited!); });
      open.id = 'savings-open-expense';
      box.appendChild(open);
    }
    form.appendChild(box);
  }
  form.appendChild(savingsField(t('savings.note'), savingsInput('savings-note', 'text', kept.note)));
  if (savingsState.error && !savingsState.confirmEntryDelete) form.appendChild(savingsElement('p', 'form-error savings-error', savingsState.error));
  const actions = savingsElement('div', 'form-actions');
  const save = savingsElement('button', 'primary', t(savingsState.saving ? 'savings.saving' : 'savings.save')) as HTMLButtonElement;
  save.type = 'submit'; save.id = 'savings-save'; save.disabled = savingsState.saving;
  actions.append(savingsButton(t('savings.cancel'), '', function () { if (savingsState.returnTo === 'passbook') showSavingsPassbook(savingsState.goalId); else showSavingsList(); }), save);
  form.appendChild(actions);
  if (edited) form.appendChild(renderSavingsEntryDelete(edited));
  form.addEventListener('submit', function (event) { event.preventDefault(); submitSavingsEntry(); });
  return form;
}

// ลบรายการ at the bottom of the edit form, asked inside the form like deleting a goal (no browser confirm).
function renderSavingsEntryDelete(item: SavingsEntry) {
  const box = savingsElement('div', 'savings-delete savings-entry-delete');
  if (!savingsState.confirmEntryDelete) {
    const open = savingsButton(t('savings.deleteEntry'), 'danger danger-button', function () { savingsState.confirmEntryDelete = true; savingsState.error = ''; renderSavings(); });
    open.id = 'savings-entry-delete';
    box.appendChild(open);
    return box;
  }
  if (item.source === 'spend') box.appendChild(savingsElement('p', 'savings-delete-confirm', t('savings.deleteSpendConfirm')));
  box.appendChild(savingsElement('p', 'savings-delete-confirm', t('savings.deleteEntryConfirm')));
  if (savingsState.error) box.appendChild(savingsElement('p', 'form-error savings-error', savingsState.error));
  const actions = savingsElement('div', 'form-actions');
  const confirm = savingsButton(t('savings.delete'), 'danger danger-button', async function () {
    confirm.disabled = true;
    const result = await apiRequest('deleteSavingsEntry', [{ id: item.id, expectedUpdatedAt: item.updatedAt }]);
    if (!result.ok) { savingsState.error = result.error.message; renderSavings(); return; }
    savingsState.confirmEntryDelete = false; savingsState.editId = ''; savingsState.view = 'passbook';
    await loadSavings();
  });
  confirm.id = 'savings-entry-delete-confirm';
  actions.append(savingsButton(t('savings.cancel'), '', function () { savingsState.confirmEntryDelete = false; savingsState.error = ''; renderSavings(); }), confirm);
  box.appendChild(actions);
  // 25.14.5: bring ยกเลิก and ลบ above the bottom menu once the question shows.
  setTimeout(function () { if (actions.isConnected) actions.scrollIntoView({ block: 'end', behavior: 'auto' }); }, 0);
  return box;
}

async function submitSavingsEntry() {
  if (savingsState.saving) return;
  const amountSatang = savingsAmountToSatang((document.getElementById('savings-amount') as HTMLInputElement).value, appCurrency().decimals);
  const goal = savingsGoal(savingsState.goalId);
  const fail = function (message: string) { savingsState.error = message; renderSavings(); };
  if (!goal) { fail(t('savings.chooseGoal')); return; }
  if (amountSatang === null) { fail(t('savings.amountInvalid')); return; }
  const edited = savingsEditedEntry();
  if (edited) { await submitSavingsEntryEdit(edited, amountSatang, fail); return; }
  if (savingsState.entryKind === 'withdraw' && amountSatang > goal.balanceSatang) { fail(t('savings.insufficient')); return; }
  const payload: CreateSavingsEntryPayload = { kind: savingsState.entryKind, goalId: goal.id, amountSatang: amountSatang,
    date: (document.getElementById('savings-date') as HTMLInputElement).value, note: (document.getElementById('savings-note') as HTMLInputElement).value.trim(), requestId: savingsState.requestId };
  savingsState.saving = true; savingsState.error = ''; renderSavings();
  const result = await apiRequest('createSavingsEntry', [payload]);
  savingsState.saving = false;
  if (!result.ok) { fail(result.error.message); return; }
  rememberSavingsGoal(goal.id);
  savingsState.view = savingsState.returnTo === 'passbook' ? 'passbook' : 'list';
  await loadSavings();
}

// The server checks the balance on every day of the changed passbook (25.13.4), so the form sends the change as typed.
async function submitSavingsEntryEdit(item: SavingsEntry, amountSatang: number, fail: (message: string) => void) {
  const payload: UpdateSavingsEntryPayload = { id: item.id, expectedUpdatedAt: item.updatedAt, amountSatang: amountSatang,
    date: (document.getElementById('savings-date') as HTMLInputElement).value, note: (document.getElementById('savings-note') as HTMLInputElement).value.trim() };
  savingsState.saving = true; savingsState.error = ''; renderSavings();
  const result = await apiRequest('updateSavingsEntry', [payload]);
  savingsState.saving = false;
  if (!result.ok) { fail(result.error.message); return; }
  savingsState.editId = ''; savingsState.view = 'passbook';
  await loadSavings();
}

function renderSavingsGoalForm() {
  const form = savingsElement('form', 'panel savings-form') as HTMLFormElement;
  form.id = 'savings-goal-form'; form.noValidate = true;
  form.appendChild(savingsElement('h1', 'screen-heading', t('savings.newGoal')));
  const kept = { name: '', target: '', due: '' };
  if (document.getElementById('savings-goal-form')) {
    kept.name = (document.getElementById('savings-goal-name') as HTMLInputElement).value;
    kept.target = (document.getElementById('savings-goal-target') as HTMLInputElement).value;
    kept.due = (document.getElementById('savings-goal-due') as HTMLInputElement).value;
  }
  if (appState.businessId === 'ALL' && bootstrapData!.businesses.length > 1) {
    form.appendChild(savingsElement('span', 'field-label', t('savings.business')));
    form.appendChild(savingsChips('business', bootstrapData!.businesses.map(function (item) { return { value: item.id, label: localName(item.nameTh, item.nameEn) }; }), savingsState.goalBusinessId,
      function (value) { savingsState.goalBusinessId = value; renderSavings(); }));
  }
  form.appendChild(savingsField(t('savings.goalName'), savingsInput('savings-goal-name', 'text', kept.name)));
  const target = savingsInput('savings-goal-target', 'number', kept.target);
  target.inputMode = appCurrency().decimals ? 'decimal' : 'numeric'; target.min = '0';
  form.appendChild(savingsField(t('savings.targetAmount') + ' (' + appCurrencyUnit() + ')', target));
  form.appendChild(savingsField(t('savings.dueDate'), savingsInput('savings-goal-due', 'date', kept.due)));
  if (savingsState.error) form.appendChild(savingsElement('p', 'form-error savings-error', savingsState.error));
  const actions = savingsElement('div', 'form-actions');
  const save = savingsElement('button', 'primary', t(savingsState.saving ? 'savings.saving' : 'savings.save')) as HTMLButtonElement;
  save.type = 'submit'; save.id = 'savings-goal-save'; save.disabled = savingsState.saving;
  actions.append(savingsButton(t('savings.cancel'), '', showSavingsList), save);
  form.appendChild(actions);
  form.addEventListener('submit', function (event) { event.preventDefault(); submitSavingsGoal(); });
  return form;
}

async function submitSavingsGoal() {
  if (savingsState.saving) return;
  const name = (document.getElementById('savings-goal-name') as HTMLInputElement).value.trim();
  const targetText = (document.getElementById('savings-goal-target') as HTMLInputElement).value.trim();
  const target = targetText ? savingsAmountToSatang(targetText, appCurrency().decimals) : null;
  const fail = function (message: string) { savingsState.error = message; renderSavings(); };
  if (!name) { fail(t('savings.nameRequired')); return; }
  if (targetText && target === null) { fail(t('savings.amountInvalid')); return; }
  const payload: CreateSavingsGoalPayload = { businessId: savingsState.goalBusinessId, name: name, targetAmountSatang: target,
    dueDate: (document.getElementById('savings-goal-due') as HTMLInputElement).value || null, requestId: savingsState.requestId };
  savingsState.saving = true; savingsState.error = ''; renderSavings();
  const result = await apiRequest('createSavingsGoal', [payload]);
  savingsState.saving = false;
  if (!result.ok) { fail(result.error.message); return; }
  savingsState.view = 'list';
  await loadSavings();
}

// Switching business or coming back to the tab starts on the goal list.
function openSavingsScreen() {
  savingsState.view = 'list'; savingsState.confirmDelete = false; savingsState.error = '';
  loadSavings();
}

// ใช้จ่าย on a goal card (25.14.4): the usual expense form, on the goal's business, with ใช้เงินออม on that goal.
function openSavingsSpend(goal: SavingsGoalSummary) {
  savingsUse.preset = goal.id;
  showManualForm(null);
  setFormFieldValue('form-type', 'expense');
  setFormFieldValue('form-business', goal.businessId);
  renderSavingsUse();
}

// เปิดรายจ่าย: the expense of a spend withdrawal, found in the list of its day; else that day's list.
async function openSavingsSpendExpense(item: SavingsEntry) {
  const goal = savingsGoal(item.goalId);
  const businessId = goal ? goal.businessId : 'ALL';
  const result = await apiRequest('listTransactions', [{ from: item.date, to: item.date, businessId: businessId, type: 'expense' }]);
  const found = result.ok ? result.data.items.find(function (expense) { return expense.id === item.transactionId; }) : null;
  if (found) { showTransactionForm(found); return; }
  appState.businessId = businessId; appState.anchorDate = item.date; renderTabs();
  setFormFieldValue('filter-from', item.date); setFormFieldValue('filter-to', item.date);
  customListRange = { from: item.date, to: item.date }; dashboardStale = true; showScreen('transactions');
}

// ---- ใช้เงินออม on the transaction form (P9-M7, docs/25 25.14.2) ----

var savingsUse: { goals: SavingsUsage['goals']; goalId: string; loaded: boolean; token: number; preset: string } = { goals: [], goalId: '', loaded: false, token: 0, preset: '' };

// Q2: only an expense of one business, not split into installments (a photo receipt counts when all its lines are in the form's business).
function savingsUseAvailable(form: TransactionFormValues, receiptBusinessIds: string[]) {
  return form.type === 'expense' && !installmentRequested(form) && !form.installmentLocked &&
    receiptBusinessIds.every(function (id) { return id === form.businessId; });
}

// The breakdown under the goals: what comes from savings and what is paid in cash (the server works it out again on save).
function savingsUseBreakdown(goal: { availableSatang: number } | null, amountSatang: number) {
  if (!goal || amountSatang <= 0) return '';
  const fromSavings = Math.min(amountSatang, Math.max(goal.availableSatang, 0));
  const cash = amountSatang - fromSavings;
  return t('savings.fromSavings', { amount: savingsMoney(fromSavings) }) + (cash > 0 ? ' · ' + t('savings.fromCash', { amount: savingsMoney(cash) }) : '');
}

function receiptBusinessIdsOnForm_(): string[] {
  const detail = typeof receiptImageState !== 'undefined' && receiptImageState ? receiptImageState.detailState : null;
  return detail && detail.items ? detail.items.map(function (item) { return String(item.businessId || ''); }) : [];
}

// Q3: the goals of the form's business, once loaded.
function savingsUseGoals() {
  const form = currentForm();
  if (!savingsUse.loaded || !savingsUseAvailable(form, receiptBusinessIdsOnForm_())) return [];
  return savingsUse.goals.filter(function (goal) { return goal.businessId === form.businessId; });
}

async function loadSavingsUse(transactionId: string) {
  const token = ++savingsUse.token;
  const preset = savingsUse.preset;
  savingsUse.preset = '';
  savingsUse.goals = []; savingsUse.goalId = ''; savingsUse.loaded = false;
  renderSavingsUse();
  const result = await apiRequest('getSavingsUsage', [transactionId ? { transactionId: transactionId } : {}]);
  if (token !== savingsUse.token || !result || !result.ok) return;
  savingsUse.goals = result.data.goals; savingsUse.goalId = result.data.selectedGoalId || preset; savingsUse.loaded = true;
  renderSavingsUse();
}

function renderSavingsUse() {
  const field = document.getElementById('form-savings-field');
  if (!field) return;
  const goals = savingsUseGoals();
  if (!goals.some(function (goal) { return goal.id === savingsUse.goalId; })) savingsUse.goalId = '';
  field.hidden = !goals.length;
  const group = document.getElementById('form-savings-chips')!;
  // Rebuilt only when the goals change: a tap that blurs the amount field fires change first, and a rebuilt chip would lose the tap.
  const key = JSON.stringify(goals.map(function (goal) { return [goal.id, goal.name]; }));
  if (group.dataset.options !== key) {
    group.dataset.options = key;
    group.textContent = '';
    goals.forEach(function (goal) {
      const chip = savingsButton(goal.name, 'choice-chip', function () { savingsUse.goalId = savingsUse.goalId === goal.id ? '' : goal.id; renderSavingsUse(); });
      chip.dataset.value = goal.id;
      group.appendChild(chip);
    });
  }
  Array.from(group.querySelectorAll('button')).forEach(function (chip) { chip.setAttribute('aria-pressed', String(chip.dataset.value === savingsUse.goalId)); });
  const selected = goals.find(function (goal) { return goal.id === savingsUse.goalId; }) || null;
  const amount = savingsAmountToSatang(formValue('form-amount'), appCurrency().decimals) || 0;
  const note = document.getElementById('form-savings-note')!;
  note.textContent = savingsUseBreakdown(selected, amount);
  note.hidden = !note.textContent;
}

// What the save sends: a new expense names its goal; an edit always says it ('' removes the withdrawal) once the goals loaded.
function savingsUsePayload(editing: boolean): { savingsGoalId?: string } {
  if (!savingsUse.loaded) return {};
  const goalId = savingsUseGoals().some(function (goal) { return goal.id === savingsUse.goalId; }) ? savingsUse.goalId : '';
  return goalId || editing ? { savingsGoalId: goalId } : {};
}
