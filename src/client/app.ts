function createInitialState(today: string): ClientAppState {
  return { businessId: 'ALL', range: 'day', anchorDate: today, profitMonth: today.slice(0, 7), profitView: 'summary', screen: 'dashboard', loading: false, error: null };
}

// Settings is the gear in the top bar (owner only, as before), not a bottom tab.
function navigationForRole(role: string) {
  return [t('nav.home'), t('nav.transactions'), t('savings.tab'), t('nav.summary')];
}

function settingsSections() { return ['general', 'ai', 'businesses', 'categories', 'users']; }
function canApplyDashboardResponse(screen: string) { return screen === 'dashboard'; }

function dashboardStatus(view: { loading?: boolean; error?: unknown; data?: { recent?: unknown[] } | null }) {
  if (view.loading) return 'loading';
  if (view.error) return 'error';
  if (!view.data || !view.data.recent || view.data.recent.length === 0) return 'empty';
  return 'ready';
}

function dashboardLoadingMode(hasData: boolean, isRefresh: boolean) {
  if (!hasData) return 'initial';
  return isRefresh ? 'refreshing' : 'switching';
}

function transactionQuery(businessId: string, filters: { from: string; to: string; type?: string; categoryId?: string; offset?: number }): ListTransactionsParams {
  return { businessId: businessId, from: filters.from, to: filters.to, type: (filters.type || '') as TransactionType | '', categoryId: filters.categoryId || '', limit: 50, offset: filters.offset || 0 };
}

function transactionListStatus(view: { loading?: boolean; error?: unknown; data?: { items?: unknown[] } | null }) {
  if (view.loading) return 'loading';
  if (view.error) return 'error';
  if (!view.data || !view.data.items || view.data.items.length === 0) return 'empty';
  return 'ready';
}

function categoriesForForm(businessId: string, type: string): Bootstrap["categories"];
function categoriesForForm(categories: Bootstrap["categories"], businessId: string, type: string): Bootstrap["categories"];
function categoriesForForm(categories: unknown, businessId: unknown, type?: unknown) { if(arguments.length===2){type=businessId;businessId=categories;categories=bootstrapData!.categories;}return (categories as { businessId: string; type: string }[]).filter(function (item) { return item.businessId === businessId && item.type === type; }); }
function validateTransactionForm(form: TransactionFormValues) {
  const errors: FormErrors = {};
  if (form.requirePayment && !form.paymentMethod) errors.paymentMethod = t('form.errorPayment');
  if (!form.businessId || form.businessId === 'ALL') errors.businessId = t('form.chooseBusiness');
  if (!form.date) errors.date = t('form.errorDate');
  if (!form.amount || Number(form.amount) <= 0) errors.amount = t('form.errorAmount');
  if (!form.categoryId) errors.categoryId = t('form.errorCategory');
  if (installmentRequested(form) && !(/^\d+$/.test(form.installmentMonths!) && Number(form.installmentMonths) >= 2 && Number(form.installmentMonths) <= 36)) errors.installmentMonths = t('form.errorInstallmentMonths');
  return errors;
}
// Installments are offered only for card expenses.
function installmentAvailable(form: TransactionFormValues) { return !form.installmentLocked && form.type === 'expense' && form.paymentMethod === 'card'; }
function installmentRequested(form: TransactionFormValues) { return installmentAvailable(form) && form.installment === 'yes'; }
function buildManualPayload(form: TransactionFormValues, requestId: string) { const payload: TransactionPayload={ requestId:requestId,businessId:form.businessId,type:form.type as TransactionType,date:form.date,amount:Number(form.amount),categoryId:form.categoryId,vendor:String(form.vendor||'').trim(),note:String(form.note||'').trim(),paymentMethod:(form.paymentMethod||'') as PaymentMethod | '',inputMethod:'manual' };if(installmentRequested(form))payload.installmentMonths=Number(form.installmentMonths);return payload; }
function createSubmitGuard(){let active=false;return{begin:function(){if(active)return false;active=true;return true;},end:function(){active=false;}};}
function draftRequestIdFor(current: string | null, generate: () => string){return current || generate();}
function isCreateSuccess(result: ApiResponse<SavedTransaction> | null | undefined){return Boolean(result && result.ok === true && result.data && result.data.id);}
function savedTransactionTarget(result: ApiSuccess<SavedTransaction>, form: TransactionFormValues){return{id:result.data.id,businessId:form.businessId,date:form.date,amount:Number(form.amount)};}
function validationErrorSummary(errors: FormErrors){return t('form.checkPrefix',{list:Array.from(new Set(Object.keys(errors).map(function(key){return errors[key];}))).join(' · ')});}
function saveFailurePresentation(error: Partial<ApiError> | null | undefined,stageOverride: string){const value=error||{};const stages: Record<string, string>={RECEIPT_STORAGE_ACCESS:t('save.stageReceipt'),RECEIPT_STORAGE_QUOTA:t('save.stageReceipt'),NETWORK_ERROR:t('save.stageNetwork'),VALIDATION_ERROR:t('save.stageValidation'),SCHEMA_UPDATE_REQUIRED:t('save.stageSchema'),DATA_ACCESS_DENIED:t('save.stageAccess'),AUTHORIZATION_REQUIRED:t('save.stageAccess'),INTERNAL_ERROR:t('save.stageSave'),CLIENT_PAYLOAD_ERROR:t('save.stagePayload'),CLIENT_RESPONSE_ERROR:t('save.stageResponse')};const code=value.code||'INTERNAL_ERROR';const stage=stageOverride||stages[code]||t('save.stageSave');const detail=value.message||t('save.failed');return{message:t('save.failure',{stage:stage,detail:detail,code:code}),stage:stage,code:code,retryable:['NETWORK_ERROR','INTERNAL_ERROR'].indexOf(code)>=0};}
function clearSaveFailure(){const box=document.getElementById('form-save-error');if(box){box.hidden=true;box.textContent='';}}
function renderSaveFailure(error: Partial<ApiError> | null | undefined,stageOverride?: string){const failure=saveFailurePresentation(error,stageOverride!);const summary=document.getElementById('form-errors');const action=document.getElementById('form-save-error');summary!.hidden=false;summary!.textContent=failure.message;if(action){action.hidden=false;action.textContent=failure.message;action.dataset.code=failure.code;}return failure;}
function focusFirstFormError(errors: FormErrors){const ids: Record<string, string>={paymentMethod:'form-payment',businessId:'form-business',date:'form-date',amount:'form-amount',categoryId:'form-category',installmentMonths:'form-installment-months'};const key=Object.keys(errors)[0];let target=ids[key]?document.getElementById(ids[key]):document.querySelector('.receipt-item [aria-invalid=true]');if(target&&(target as HTMLElement).hidden)target=document.querySelector('#'+target.id+'-chips button')||target.parentElement;if(target){/* Focusing a text field here would open the keyboard and hide the save bar holding this error. */if(!(touchInputDevice_()&&isKeyboardField_(target)))(target as HTMLElement).focus();target.scrollIntoView({block:'center'});}}

// The owner's currency from getBootstrap().general.currencyFormat; Thai Baht until it has loaded, matching generalSettingsFrom_.
function appCurrency() { return typeof bootstrapData !== 'undefined' && bootstrapData && bootstrapData.general && bootstrapData.general.currencyFormat || { symbol: '฿', decimals: 2, unit: 'บาท' }; }

function formatMoney(value: number | string | null | undefined) {
  const amount = Number(value || 0);
  const currency = appCurrency();
  return currency.symbol + new Intl.NumberFormat('en-US', { minimumFractionDigits: Number.isInteger(amount) ? 0 : currency.decimals, maximumFractionDigits: currency.decimals }).format(amount);
}

// The amount field follows the currency's decimals: whole units only for currencies such as JPY.
function applyCurrencyToForm() {
  const currency = appCurrency();
  const step = currency.decimals ? '0.' + '0'.repeat(currency.decimals - 1) + '1' : '1';
  const input = document.getElementById('form-amount');
  (input! as HTMLInputElement).step = step; (input! as HTMLInputElement).min = step; input!.inputMode = currency.decimals ? 'decimal' : 'numeric';
  document.getElementById('form-amount-unit')!.textContent = appCurrencyUnit();
}

// The word after amounts: Thai has a word per currency (บาท); the other languages show the currency code (THB).
function appCurrencyUnit() {
  const code = typeof bootstrapData !== 'undefined' && bootstrapData && bootstrapData.general && bootstrapData.general.currency || 'THB';
  return i18nLanguage === 'th' ? appCurrency().unit : code;
}

function apiFailureResponse(error: unknown) {
  const detail = String(error && (error as Error).message || '');
  if (/authori[sz]ation.*required|oauth/i.test(detail)) return { ok:false,error:{code:'AUTHORIZATION_REQUIRED',message:t('error.authorize')} };
  if (/permission|access denied|insufficient/i.test(detail)) return { ok:false,error:{code:'DATA_ACCESS_DENIED',message:t('server.accessDenied')} };
  return { ok:false,error:{code:'NETWORK_ERROR',message:t('error.network')} };
}

// A failed response's message is shown in the app language (translateServerMessage in i18n.ts).
function localizeResponseError_<T>(result: T): T {
  const response = result as unknown as { ok?: boolean; error?: { message?: string } };
  if (response && response.ok === false && response.error && typeof response.error.message === 'string') response.error.message = translateServerMessage(response.error.message);
  return result;
}

function emptyResponseFailure() {
  return { ok: false, error: { code: 'EMPTY_RESPONSE', message: t('error.emptyResponse') } };
}

var apiRequestTimeoutMs = 30000;

// Settings writes are included because the list shows business, category and user names.
var transactionWriteApis = ['createTransaction', 'updateTransaction', 'deleteTransaction', 'createBusiness', 'archiveBusiness', 'createCategory', 'updateCategory', 'archiveCategory', 'createUser', 'updateUser', 'createSavingsGoal', 'deleteSavingsGoal', 'createSavingsEntry', 'setOpeningCash', 'updateSavingsEntry', 'deleteSavingsEntry'];
var balanceWriteApis = ['createTransaction', 'updateTransaction', 'deleteTransaction', 'deleteSavingsGoal', 'createSavingsEntry', 'setOpeningCash', 'updateSavingsEntry', 'deleteSavingsEntry'];

// The result is the function's ApiResponse; transport failures and timeouts come back as an ok:false response too.
function apiRequest<K extends keyof ClientApi>(name: K, args?: Parameters<ClientApi[K]>, timeoutMs?: number): Promise<ReturnType<ClientApi[K]>> {
  const call = new Promise<ReturnType<ClientApi[K]>>(function (resolve) {
    (google.script.run.withSuccessHandler(function (result) { resolve((result == null ? emptyResponseFailure() : localizeResponseError_(result)) as ReturnType<ClientApi[K]>); }).withFailureHandler(function (error) { resolve(apiFailureResponse(error) as ReturnType<ClientApi[K]>); })[name] as (...args: unknown[]) => void).apply(null, (args || []) as unknown[]);
  }).catch(function (error) { return apiFailureResponse(error) as ReturnType<ClientApi[K]>; });
  // Any settled write drops the stored lists, even a failed one: a lost response may still have changed the sheet.
  if (transactionWriteApis.indexOf(name) >= 0) call.then(function () { transactionCache.clear(); dashboardCache.clear(); receiptImageCache = {}; });
  // These change the home balances (K8) from another screen, so home reads them again on return.
  if (balanceWriteApis.indexOf(name) >= 0) call.then(function () { if (appState.screen !== 'dashboard') dashboardStale = true; });
  if (!timeoutMs) return call;
  return new Promise<ReturnType<ClientApi[K]>>(function (resolve) {
    const timer = setTimeout(function () { resolve(({ ok: false, error: { code: 'TIMEOUT', message: t('error.timeout') } }) as ReturnType<ClientApi[K]>); }, timeoutMs);
    call.then(function (result) { clearTimeout(timer); resolve(result); });
  });
}

function createDashboardRequestController(request: (params: DashboardParams) => Promise<ApiResponse<Dashboard>>, onSuccess: (result: ApiResponse<Dashboard>, params: DashboardParams) => void, onFailure: (error: Error, params: DashboardParams) => void) {
  var version = 0;
  return {
    request: function (params: DashboardParams) {
      var requestVersion = ++version;
      return Promise.resolve(request(params)).then(function (result) {
        if (requestVersion === version) onSuccess(result, params);
        return result;
      }).catch(function (error) {
        if (requestVersion === version) onFailure(error, params);
        return null;
      });
    },
    currentVersion: function () { return version; },
    invalidate: function () { version += 1; }
  };
}

function createDashboardRequestScheduler(request: (params: DashboardParams) => void, setTimer: (callback: () => void, ms: number) => number, clearTimer: (timer: number) => void) {
  var timer: number | null = null;
  return {
    schedule: function (params: DashboardParams) {
      if (timer !== null) clearTimer(timer);
      timer = setTimer(function () { timer = null; request(params); }, 100);
    },
    // Returns true when a scheduled request was dropped.
    cancel: function () {
      if (timer === null) return false;
      clearTimer(timer); timer = null; return true;
    }
  };
}

// The owner's timezone from getBootstrap().general, the same value the server uses; the default until it has loaded.
function appTimezone() { return typeof bootstrapData !== 'undefined' && bootstrapData && bootstrapData.general && bootstrapData.general.timezone || 'Asia/Bangkok'; }

function todayInAppTimezone() {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: appTimezone(), year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const values: Record<string, string> = {}; parts.forEach(function (part) { values[part.type] = part.value; });
  return values.year + '-' + values.month + '-' + values.day;
}

function shiftAnchor(dateString: string, range: string, direction: number) {
  const parts = dateString.split('-').map(Number);
  const date = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  date.setUTCDate(1);
  if (range === 'day' || range === 'week') date.setUTCMonth(date.getUTCMonth() + direction);
  else date.setUTCFullYear(date.getUTCFullYear() + direction);
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(parts[2], lastDay));
  return date.toISOString().slice(0, 10);
}

// The owner's week start from getBootstrap().general; 'monday' until it has loaded, matching generalSettingsFrom_.
function appWeekStart() { return typeof bootstrapData !== 'undefined' && bootstrapData && bootstrapData.general && bootstrapData.general.weekStart === 'sunday' ? 'sunday' : 'monday'; }

function periodBounds(range: string, anchorDate: string, weekStart?: string) {
  const parts = anchorDate.split('-').map(Number);
  const startDay = (weekStart || appWeekStart()) === 'sunday' ? 0 : 1;
  const offset = function (date: Date) { return (date.getUTCDay() - startDay + 7) % 7; };
  const iso = function (date: Date) { return date.toISOString().slice(0, 10); };
  if (range === 'month') return { from: parts[0] + '-01-01', to: parts[0] + '-12-31' };
  const monthStart = new Date(Date.UTC(parts[0], parts[1] - 1, 1));
  const monthEnd = new Date(Date.UTC(parts[0], parts[1], 0));
  if (range === 'day') return { from: iso(monthStart), to: iso(monthEnd) };
  return {
    from: iso(new Date(monthStart.getTime() - offset(monthStart) * 86400000)),
    to: iso(new Date(monthEnd.getTime() + (6 - offset(monthEnd)) * 86400000))
  };
}

// Same text as dashboardPeriodLabel(getDashboard().period), built from the client state so it never waits for the server.
function periodLabelText(range: string, anchorDate: string) {
  const parts = anchorDate.split('-').map(Number);
  if (range === 'month') return String(parts[0]);
  const bounds = periodBounds(range, anchorDate);
  return dashboardPeriodLabel({ range: range, label: monthYearLabel(parts[1] - 1, parts[0]), from: bounds.from, to: bounds.to });
}
function displayDate(dateString: string) { const parts = dateString.split('-'); return parts[2] + '/' + parts[1] + '/' + parts[0]; }

var appState = createInitialState(typeof document === 'undefined' ? '2026-09-10' : todayInAppTimezone());
var bootstrapData: Bootstrap | null = null;
var dashboardDataLoaded = false;
var dashboardStale = false;

function setStatus(kind: string, message: string) {
  const element = document.getElementById('status');
  element!.hidden = !message; element!.dataset.kind = kind; element!.textContent = message || '';
  element!.dataset.owner = '';
}
// Clears the loading message only while it is still the one home put up, so another screen's message stays.
function clearDashboardStatus() {
  if (document.getElementById('status')!.dataset.owner === 'dashboard') setStatus('', '');
}

function setDashboardVisualState(state: string) {
  const dashboard = document.getElementById('dashboard');
  if (!dashboard) return;
  dashboard.classList.remove('dashboard-initial', 'dashboard-switching', 'dashboard-refreshing', 'dashboard-error');
  if (state !== 'ready') dashboard.classList.add('dashboard-' + state);
  dashboard.setAttribute('aria-busy', String(state === 'initial' || state === 'switching' || state === 'refreshing'));
}

function beginDashboardLoading(isRefresh: boolean) {
  const state = dashboardLoadingMode(dashboardDataLoaded, isRefresh);
  setDashboardVisualState(state);
  setStatus('loading', state === 'refreshing' ? t('status.refreshing') : t('status.loadingEllipsis'));
  document.getElementById('status')!.dataset.owner = 'dashboard';
}

function showDashboardError(message: string) {
  setDashboardVisualState('error');
  const status = document.getElementById('status');
  status!.textContent = message;
  const retry = document.createElement('button');
  retry.type = 'button'; retry.textContent = t('common.retry');
  retry.addEventListener('click', function () { loadDashboard(true); });
  status!.appendChild(retry);
  status!.hidden = false;
}

function renderNavigation() {
  const nav = document.getElementById('bottom-nav'); nav!.textContent = '';
  const screens = ['dashboard', 'transactions', 'savings', 'profit'];
  document.getElementById('settings-gear')!.hidden = bootstrapData!.user.role !== 'owner';
  navigationForRole(bootstrapData!.user.role).forEach(function (label, index) {
    const button = document.createElement('button'); button.textContent = label; button.dataset.screen = screens[index];
    nav!.appendChild(button);
    button.addEventListener('click', function () { showScreen(screens[index]); });
    if (index === 1) {
      const add = document.createElement('button'); add.id = 'bottom-add-transaction'; add.className = 'nav-add'; add.type = 'button'; add.textContent = t('nav.add'); add.setAttribute('aria-label', t('form.addTitle'));
      add.addEventListener('click', function () { showManualForm(null); }); nav!.appendChild(add);
    }
  });
  updateNavigationState_();
}

function updateNavigationState_() {
  const activeScreen = appState.screen === 'form' || appState.screen === 'saved' ? 'transactions' : appState.screen;
  document.querySelectorAll('#bottom-nav button, #settings-gear, #user-name').forEach(function (button) {
    if ((button as HTMLElement).dataset.screen === activeScreen) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
}

function showScreen(screen: string) {
  appState.screen = screen;
  document.getElementById('app')!.dataset.screen = screen;
  syncFormFieldFocus_();
  document.getElementById('dashboard')!.hidden = screen !== 'dashboard';
  document.getElementById('transactions-screen')!.hidden = screen !== 'transactions';
  document.getElementById('transaction-form-screen')!.hidden = screen !== 'form';
  document.getElementById('transaction-saved-screen')!.hidden = screen !== 'saved';
  document.getElementById('savings-screen')!.hidden = screen !== 'savings';
  document.getElementById('profit-screen')!.hidden = screen !== 'profit';
  document.getElementById('settings-screen')!.hidden = screen !== 'settings';
  document.getElementById('account-screen')!.hidden = screen !== 'account';
  if (screen === 'account') loadAccount();
  updateNavigationState_();
  renderPeriodLabel();
  // A home request still waiting for its short delay would put its loading message on this screen; home reloads on return.
  if (screen !== 'dashboard' && dashboardRequestScheduler.cancel()) { dashboardStale = true; clearDashboardStatus(); }
  if (screen === 'dashboard' && dashboardStale) { dashboardStale = false; loadDashboard(); }
  if (screen === 'transactions') loadTransactions();
  if (screen === 'savings') openSavingsScreen();
  if (screen === 'profit') loadProfitLoss();
  if (screen === 'settings') loadSettings();
}

// Lists already fetched, kept in memory only. A request started before clear() cannot be stored once a write has happened.
var TRANSACTION_CACHE_TTL_MS = 5 * 60 * 1000;
function createTransactionCache<T>(ttlMs: number, now: () => number) {
  var entries: Record<string, { data: T; storedAt: number }> = {};
  var generation = 0;
  // After a write, a read can still return the rows as they were before it (a list read straight after ลบรูป still
  // showed ดูใบเสร็จ), so the first response for each key is shown but not kept, and the next visit asks again.
  var unkeptAfterWrite: Record<string, boolean> | null = null;
  return {
    key: function (userEmail: string, query: Partial<ListTransactionsParams>) { return JSON.stringify([userEmail, query.businessId, query.from, query.to, query.type, query.categoryId, query.limit, query.offset]); },
    get: function (key: string): T | null {
      var entry = entries[key];
      if (!entry) return null;
      if (now() - entry.storedAt >= ttlMs) { delete entries[key]; return null; }
      return entry.data;
    },
    set: function (key: string, data: T, requestGeneration: number) {
      if (requestGeneration !== generation) return;
      if (unkeptAfterWrite && !unkeptAfterWrite[key]) { unkeptAfterWrite[key] = true; return; }
      entries[key] = { data: data, storedAt: now() };
    },
    clear: function () { entries = {}; generation += 1; unkeptAfterWrite = {}; },
    generation: function () { return generation; }
  };
}
var transactionCache = createTransactionCache<TransactionList>(TRANSACTION_CACHE_TTL_MS, function () { return Date.now(); });
// Home data by business and period, kept like the lists so a return to home shows at once.
var dashboardCache = createTransactionCache<Dashboard>(TRANSACTION_CACHE_TTL_MS, function () { return Date.now(); });
function dashboardCacheKey(params: DashboardParams) { return JSON.stringify([bootstrapData!.user.email, params.businessId, params.range, params.anchorDate]); }

var transactionRequestVersion = 0;
var transactionItemsById: Record<string, ClientTransaction> = {};
var transactionOffset = 0;
function refreshTransactionCategories() {
  const select = document.getElementById('filter-category');
  const selected = (select! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value;
  select!.textContent = '';
  const all = document.createElement('option'); all.value = ''; all.textContent = t('common.all'); select!.appendChild(all);
  const type = (document.getElementById('filter-type')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value;
  const categories = bootstrapData!.categories.filter(function (item) { return (appState.businessId === 'ALL' || item.businessId === appState.businessId) && (!type || item.type === type); });
  const nameCounts = categories.reduce(function (counts, item) { const name = localName(item.nameTh, item.nameEn); counts[name] = (counts[name] || 0) + 1; return counts; }, {} as Record<string, number>);
  const businessNames = bootstrapData!.businesses.reduce(function (names, item) { names[item.id] = localName(item.nameTh, item.nameEn); return names; }, {} as Record<string, string>);
  categories.forEach(function (item) {
    const suffix = appState.businessId === 'ALL' && nameCounts[localName(item.nameTh, item.nameEn)] > 1 ? ' · ' + (businessNames[item.businessId] || item.businessId) : '';
    const option = document.createElement('option'); option.value = item.id; option.textContent = localName(item.nameTh, item.nameEn) + suffix; select!.appendChild(option);
  });
  (select! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value = Array.from((select! as HTMLSelectElement).options).some(function (option) { return option.value === selected; }) ? selected : '';
}
function showTransactionsError(detail: string, retryOffset: number) {
  setStatus('error', t('list.loadFailed', { detail: detail }));
  const retry = document.createElement('button');
  retry.type = 'button'; retry.textContent = t('common.retry');
  retry.addEventListener('click', function () { loadTransactions(retryOffset); });
  document.getElementById('status')!.appendChild(retry);
}
async function loadTransactions(offset?: number, refresh?: boolean) {
  transactionOffset = typeof offset === 'number' ? offset : 0;
  const retryOffset = transactionOffset;
  const version = ++transactionRequestVersion;
  let settled = false;
  let failure = 'UNKNOWN';
  try {
    refreshTransactionCategories();
    const filters = { from: (document.getElementById('filter-from')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value, to: (document.getElementById('filter-to')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value, type: (document.getElementById('filter-type')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value, categoryId: (document.getElementById('filter-category')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value };
    (filters as typeof filters & { offset?: number }).offset = transactionOffset;
    const query = transactionQuery(appState.businessId, filters);
    const cacheKey = transactionCache.key(bootstrapData!.user.email, query);
    const cached = refresh === true ? null : transactionCache.get(cacheKey);
    if (cached) { renderTransactionList(cached); settled = true; return; }
    setStatus('loading', t('status.loading'));
    const generation = transactionCache.generation();
    const result = await apiRequest('listTransactions', [query], apiRequestTimeoutMs);
    if (version !== transactionRequestVersion) { settled = true; return; }
    if (!result || !result.ok) { failure = result && result.error ? result.error.code + ': ' + result.error.message : 'EMPTY_RESPONSE'; return; }
    renderTransactionList(result.data);
    transactionCache.set(cacheKey, result.data, generation);
    settled = true;
  } catch (error) {
    failure = (error && (error as Error).name || 'Error') + ': ' + (error && (error as Error).message);
    console.error('loadTransactions failed: ' + failure, error && (error as Error).stack);
  } finally {
    if (!settled) showTransactionsError(failure, retryOffset);
  }
}

function renderTransactionList(data: TransactionList) {
  document.getElementById('list-income')!.textContent = formatMoney(data.summary.income);
  document.getElementById('list-expense')!.textContent = formatMoney(data.summary.expense);
  document.getElementById('list-net')!.textContent = formatMoney(data.summary.net);
  const container = document.getElementById('transaction-list'); container!.textContent = '';
  transactionItemsById = {};
  var previousDate: string | null = null;
  data.items.forEach(function (item) {
    transactionItemsById[item.id] = item;
    if (item.date !== previousDate) {
      const day = document.createElement('div'); day.className = 'transaction-day'; day.textContent = item.date;
      container!.appendChild(day); previousDate = item.date;
    }
    const row = transactionRowElement(item, 'transaction-entry');
    row.tabIndex = 0; row.addEventListener('click', function(){ showTransactionForm(item); });
    container!.appendChild(row);
  });
  setStatus('', data.items.length ? '' : t('common.noData'));
  // The same pager is rendered above and below the list; only the bottom one keeps the button ids.
  ([['transaction-pager-top', false], ['transaction-pager', true]] as [string, boolean][]).forEach(function (target) {
    const pager = document.getElementById(target[0]);
    if (!pager) return;
    pager.textContent = '';
    // One page only: both buttons would be disabled, so the pager is not shown.
    pager.hidden = transactionOffset === 0 && data.total <= 50;
    ([['transactions-prev', t('list.prev'), -50, transactionOffset === 0], ['transactions-next', t('list.next'), 50, transactionOffset + 50 >= data.total]] as [string, string, number, boolean][]).forEach(function (item) {
      const button = document.createElement('button'); if (target[1]) button.id = item[0]; button.textContent = item[1]; button.disabled = item[3];
      button.addEventListener('click', function () { loadTransactions(Math.max(0, transactionOffset + item[2])).then(scrollToTransactionsTop); }); pager.appendChild(button);
    });
  });
}

// After a page change, bring the list heading to the top of the window (the page itself scrolls).
function scrollToTransactionsTop() {
  const heading = document.getElementById('transactions-heading');
  if (heading) window.scrollTo({ top: Math.max(0, heading.getBoundingClientRect().top + window.scrollY - 8), behavior: 'instant' });
}

// One transaction line for home (recent) and the transactions screen, so both keep the same layout:
// date, detail (with the receipt link under it) on the left, amount at the right edge.
function transactionRowElement(item: ClientTransaction, extraClass?: string) {
  const row = document.createElement('div'); row.className = 'transaction-row' + (extraClass ? ' ' + extraClass : '');
  const date = document.createElement('small'); date.className = 'transaction-date'; date.textContent = item.date;
  const detail = document.createElement('div'); detail.className = 'transaction-detail'; detail.textContent = transactionDisplayDetail(item);
  const amount = document.createElement('span'); amount.className = 'amount ' + item.type; amount.textContent = (item.type === 'income' ? '+' : '−') + formatMoney(item.amount);
  row.append(date, detail, amount);
  const receiptUrls = receiptUrlList(item.receiptUrl || item.installmentReceiptUrl);
  if (receiptUrls.length) {
    // Every receipt opens the in-app viewer; the images load only then, so the list stays as fast as before.
    const receipt = document.createElement('button'); receipt.type = 'button'; receipt.className = 'receipt-action'; receipt.textContent = receiptUrls.length > 1 ? t('list.viewReceipt') + ' 📷' + receiptUrls.length : t('list.viewReceipt');
    receipt.addEventListener('click', function (event) { event.stopPropagation(); openReceiptViewerUrls(receiptUrls, 0, item.id); });
    row.append(receipt);
  }
  return row;
}

function transactionDisplayDetail(item: ClientTransaction) {
  const tax = item.receiptTaxSatang > 0 ? t('list.receiptTax', { amount: formatMoney(item.receiptTaxSatang / 100) }) : '';
  return [item.productName, localName(item.categoryNameTh, item.categoryNameEn), localName(item.businessNameTh, item.businessNameEn), tax].filter(Boolean).join(' · ');
}

var editingTransaction: ClientTransaction | null = null;
var formGeneration = 0;
var formSubmitGuard = createSubmitGuard();
var draftRequestId: string | null = null;
var savedTransaction: { id: string; businessId: string; date: string; amount: number } | null = null;
function formValue(id: string){return (document.getElementById(id)! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value;}
function currentForm(){return{type:formValue('form-type'),businessId:formValue('form-business'),date:formValue('form-date'),amount:formValue('form-amount'),categoryId:formValue('form-category'),vendor:formValue('form-vendor'),paymentMethod:formValue('form-payment'),note:formValue('form-note'),installment:formValue('form-installment'),installmentMonths:formValue('form-installment-months'),installmentLocked:Boolean(editingTransaction&&editingTransaction.installmentMonths>0),requirePayment:!editingTransaction};}
function markPaymentMissing(missing: boolean){const group=document.getElementById('form-payment-chips');if(missing)group!.setAttribute('aria-invalid','true');else group!.removeAttribute('aria-invalid');}
// Receipts of installment rows are shown read-only: the first row its own, later rows the first row's.
function renderInstallmentReceipt(item: ClientTransaction | null){const locked=Boolean(item&&item.installmentMonths>0);const references=locked?receiptUrlList(item!.receiptUrl||item!.installmentReceiptUrl):[];const reference=references[0]||'';const link=document.getElementById('receipt-reference');link!.hidden=!reference;link!.onclick=references.length?function(event){event.preventDefault();openReceiptViewerUrls(references,0,item!.id);}:null;if(reference){(link! as HTMLAnchorElement).href=reference;setReceiptImageSrc_(document.getElementById('receipt-reference-image') as HTMLImageElement,{source:{transactionId:item!.id,index:0}});document.getElementById('receipt-reference-label')!.textContent=(item!.receiptUrl?t('form.receiptReadOnly'):t('form.receiptFirstInstallment'))+(references.length>1?' 📷'+references.length:'');}/* A saved photo hides picking a new one until its receipt loads: a receipt with lines shows the buttons again, a photo alone cannot take one yet. */const savedPhoto=Boolean(item&&item.receiptUrl);['receipt-select','receipt-capture'].forEach(function(id){document.getElementById(id)!.hidden=locked||savedPhoto;});}
// A photo saved without analysis has no receipts row, so no editable preview: show the saved images read-only, as installments do.
function showSavedPhotoReference_(item: ClientTransaction){const references=receiptUrlList(item.receiptUrl);if(!references.length)return;const link=document.getElementById('receipt-reference') as HTMLAnchorElement;link.hidden=false;link.href=references[0];link.onclick=function(event){event.preventDefault();openReceiptViewerUrls(references,0,item.id);};setReceiptImageSrc_(document.getElementById('receipt-reference-image') as HTMLImageElement,{source:{transactionId:item.id,index:0}});document.getElementById('receipt-reference-label')!.textContent=t('form.receiptReadOnly')+(references.length>1?' 📷'+references.length:'');}
function refreshInstallmentFields(){const form=currentForm();document.getElementById('form-installment-field')!.hidden=!installmentAvailable(form);document.getElementById('form-installment-months-field')!.hidden=!installmentRequested(form);}
// The chips only draw the hidden selects, which stay the form's single source of values.
function renderChoiceChips(selectId: string,aiValue?: string | null){const select=document.getElementById(selectId);const group=document.getElementById(selectId+'-chips');const options=Array.from((select! as HTMLSelectElement).options);const key=JSON.stringify(options.map(function(option){return[option.value,option.textContent];}));if(group!.dataset.options!==key){group!.dataset.options=key;group!.textContent='';options.forEach(function(option){if(!option.value){if(option.disabled){const note=document.createElement('small');note.className='muted';note.textContent=option.textContent;group!.appendChild(note);}return;}const chip=document.createElement('button');chip.type='button';chip.className='choice-chip';chip.dataset.value=option.value;chip.textContent=option.textContent;chip.addEventListener('click',function(){const same=(select! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value===option.value;if(same&&selectId!=='form-payment')return;setFormFieldValue(selectId,same?'':option.value);});group!.appendChild(chip);});}Array.from(group!.querySelectorAll('button')).forEach(function(chip){chip.setAttribute('aria-pressed',String(chip.dataset.value===(select! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value));chip.classList.toggle('ai-picked',Boolean(aiValue)&&chip.dataset.value===aiValue);});}
function setFormFieldValue(id: string,value: string | number){const field=document.getElementById(id);(field! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value=value as string;field!.dispatchEvent(new Event('change',{bubbles:true}));}
function yesterdayOf(date: string){return new Date(Date.parse(date+'T00:00:00Z')-86400000).toISOString().slice(0,10);}
function renderDateChoice(){const date=formValue('form-date');const today=todayInAppTimezone();const receiptDate=typeof receiptImageState!=='undefined'&&receiptImageState?receiptImageState.dateFromReceipt:'';document.getElementById('form-date-today')!.setAttribute('aria-pressed',String(date===today));document.getElementById('form-date-yesterday')!.setAttribute('aria-pressed',String(date===yesterdayOf(today)));const source=document.getElementById('form-date-source');source!.textContent=receiptDate&&date===receiptDate?t('form.dateFromReceipt'):(date===today?t('common.today'):'');source!.hidden=!source!.textContent;}
function renderFormChoices(){const analysis=typeof receiptImageState!=='undefined'&&receiptImageState?receiptImageState.analysis:null;if(formValue('form-payment'))markPaymentMissing(false);renderChoiceChips('form-payment');renderChoiceChips('form-type');renderChoiceChips('form-business');renderChoiceChips('form-category',analysis&&analysis.categoryId);renderDateChoice();/* A change to these during analysis would discard its result. */const analyzing=typeof receiptImageState!=='undefined'&&Boolean(receiptImageState)&&receiptImageState!.analysisStatus==='analyzing';document.querySelectorAll('#form-type-chips button,#form-category-chips button,#form-date-today,#form-date-yesterday,#form-date').forEach(function(control){(control as HTMLButtonElement | HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).disabled=analyzing;});}
// iOS keeps the layout viewport at full height under the keyboard, so sticky and fixed bars cannot sit above it: they are hidden while a field has focus.
function touchInputDevice_(){return window.matchMedia('(hover:none) and (pointer:coarse)').matches;}
function isKeyboardField_(element: Element | null){return Boolean(element)&&/^(TEXTAREA|SELECT)$/.test(element!.tagName)||(Boolean(element)&&element!.tagName==='INPUT'&&!/^(checkbox|radio|file)$/.test((element as HTMLInputElement).type));}
// iOS opens the keyboard only for a field the user touched or reached from one with the keyboard's arrows. Focus moved by
// code (a re-render, the end of an analysis) opens none, so it must not hide the bars (#111).
var typedField_: Element | null=null;
var lastUserInputAt_=0;
/* iOS Safari can keep a field focused after its keyboard is closed (Done, a swipe), so focus alone does not mean the keyboard is out.
   The keyboard shows as a visualViewport shorter than the tallest height seen at this width. Without visualViewport, focus decides as before. */
let keyboardBaseline_={width:0,height:0};
function keyboardOpen_(){const viewport=window.visualViewport;if(!viewport)return true;const width=Math.round(viewport.width);if(width!==keyboardBaseline_.width)keyboardBaseline_={width:width,height:viewport.height};if(viewport.height>keyboardBaseline_.height)keyboardBaseline_.height=viewport.height;return viewport.height<keyboardBaseline_.height-150;}
function syncFormFieldFocus_(){const active=document.activeElement;if(active!==typedField_)typedField_=null;const open=keyboardOpen_();document.getElementById('app')!.classList.toggle('form-field-focused',appState.screen==='form'&&Boolean(typedField_)&&isKeyboardField_(active)&&document.getElementById('transaction-form')!.contains(active)&&open);}
function initializeFormFieldFocus_(){const form=document.getElementById('transaction-form');let pending: ReturnType<typeof setTimeout> | null=null;['pointerdown','pointerup','touchstart','touchend','keydown'].forEach(function(name){document.addEventListener(name,function(){lastUserInputAt_=Date.now();},true);});form!.addEventListener('focusin',function(event){clearTimeout(pending as number | undefined);const target=event.target as Element;typedField_=isKeyboardField_(target)&&(Date.now()-lastUserInputAt_<1000||Boolean(typedField_))?target:null;syncFormFieldFocus_();});/* WebKit sends no focusout when a re-render removes the focused field. */new MutationObserver(syncFormFieldFocus_).observe(document.getElementById('receipt-details')!,{childList:true,subtree:true});/* The delay lets focus land on the next field first, so moving between fields never shows the bars. */form!.addEventListener('focusout',function(){clearTimeout(pending as number | undefined);pending=setTimeout(syncFormFieldFocus_,100);});/* The keyboard opening or closing resizes the visual viewport. */if(window.visualViewport){keyboardOpen_();window.visualViewport.addEventListener('resize',syncFormFieldFocus_);}}
function refreshFormCategories(){const select=document.getElementById('form-category');const selected=(select! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value;select!.textContent='';const blank=document.createElement('option');blank.value='';blank.textContent=t('common.choose');select!.appendChild(blank);categoriesForForm(bootstrapData!.categories,formValue('form-business'),formValue('form-type')).forEach(function(item){const option=document.createElement('option');option.value=item.id;option.textContent=localName(item.nameTh,item.nameEn);select!.appendChild(option);});(select! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value=selected;}
function showManualForm(item: ClientTransaction | null){formGeneration+=1;setSavedReceiptLoad_('');savedReceiptItem=null;if(typeof clearReceiptImage==='function')clearReceiptImage();document.getElementById('form-errors')!.hidden=true;clearSaveFailure();markPaymentMissing(false);(document.getElementById('form-save')! as HTMLButtonElement | HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).disabled=false;document.getElementById('form-save')!.textContent=t('common.save');editingTransaction=item||null;if(!item)draftRequestId=draftRequestIdFor(null,function(){return crypto.randomUUID();});showScreen('form');const business=document.getElementById('form-business');business!.textContent='';const hasBusinesses=bootstrapData!.businesses.length>0;(business! as HTMLButtonElement | HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).disabled=!hasBusinesses;if(!hasBusinesses){const empty=document.createElement('option');empty.value='';empty.textContent=t('form.noBusinesses');empty.disabled=true;business!.appendChild(empty);(document.getElementById('form-save')! as HTMLButtonElement | HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).disabled=true;}bootstrapData!.businesses.forEach(function(item){const option=document.createElement('option');option.value=item.id;option.textContent=localName(item.nameTh,item.nameEn);business!.appendChild(option);});(document.getElementById('form-type')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value=item?item.type:'expense';(business! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value=item?item.businessId:(bootstrapData!.businesses.some(function(entry){return entry.id===appState.businessId;})?appState.businessId:(hasBusinesses?bootstrapData!.businesses[0].id:''));(document.getElementById('form-date')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value=item?item.date:todayInAppTimezone();(document.getElementById('form-amount')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value=(item?item.amount:'') as string;(document.getElementById('form-vendor')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value=item?item.vendor:'';(document.getElementById('form-payment')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value=item?item.paymentMethod:'';(document.getElementById('form-note')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value=item?item.note:'';(document.getElementById('form-installment')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value='no';(document.getElementById('form-installment-months')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value='';refreshInstallmentFields();renderInstallmentReceipt(item);refreshFormCategories();(document.getElementById('form-category')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value=item?item.categoryId:'';document.getElementById('form-delete')!.hidden=!item;askDeleteFromForm(false);document.getElementById('form-title')!.textContent=item?t('form.editTitle'):t('form.addTitle');renderFormChoices();if(typeof loadSavingsUse==='function')loadSavingsUse(item?item.id:'');}
function renderSavedTransaction(target: { id: string; businessId: string; date: string; amount: number }){const business=bootstrapData!.businesses.find(function(item){return item.id===target.businessId;});document.getElementById('saved-transaction-summary')!.textContent=target.date+' · '+(business?localName(business.nameTh,business.nameEn):target.businessId)+' · '+formatMoney(target.amount);}
// Drive file links (…/file/d/<id>/view or ?id=<id>) open a viewer page; the thumbnail endpoint returns the image itself.
// Saved images come through getReceiptImage: iOS blocks the third-party Google cookies a direct drive.google.com image needs.
// Each image loads once, only when a viewer or thumbnail shows it.
var receiptImageCache: Record<string, Promise<string>>={};
function loadReceiptImage(source: ReceiptImageParams){const key=source.transactionId+'|'+source.index;if(!receiptImageCache[key])receiptImageCache[key]=apiRequest('getReceiptImage',[{transactionId:source.transactionId,index:source.index}],60000).then(function(result){if(!result||!result.ok||!result.data){delete receiptImageCache[key];throw new Error('image');}return 'data:'+result.data.mimeType+';base64,'+result.data.base64;});return receiptImageCache[key];}
// image: { previewUrl } for a picked image, or { source: { transactionId, index } } for a saved one. onState gets 'loading', 'done' or 'failed'.
function setReceiptImageSrc_(img: HTMLImageElement & { receiptImageToken?: object },image: ReceiptImageEntry,onState?: (state: string) => void){if(image.previewUrl){img.receiptImageToken={};img.src=image.previewUrl;if(onState)onState('done');return;}img.removeAttribute('src');if(!image.source){if(onState)onState('failed');return;}const token={};img.receiptImageToken=token;if(onState)onState('loading');loadReceiptImage(image.source).then(function(url){image.previewUrl=url;if(img.receiptImageToken!==token)return;img.src=url;if(onState)onState('done');},function(){if(img.receiptImageToken===token&&onState)onState('failed');});}
// receipt_url holds one Drive link, or 2-3 joined with ',' in attach order.
function receiptUrlList(value: unknown){return String(value||'').split(',').map(function(part){return part.trim();}).filter(Boolean);}
// Full-screen viewer for a receipt's images: arrows, swipe, Escape. Each image is requested only when it is shown.
var receiptViewer: { images: ReceiptViewerImage[]; index: number }={images:[],index:0};
function openReceiptViewerUrls(urls: string[],index: number,transactionId: string){openReceiptViewer(urls.map(function(url,position){return{url:url,source:{transactionId:transactionId,index:position}};}),index);}
function openReceiptViewer(images: ReceiptViewerImage[],index: number){if(!images.length)return;receiptViewer={images:images,index:Math.max(0,Math.min(images.length-1,index||0))};clearTimeout(receiptViewerCloseTimer as number | undefined);receiptViewerCloseTimer=null;document.getElementById('receipt-viewer')!.classList.remove('closing');document.getElementById('receipt-viewer')!.hidden=false;renderReceiptViewer();document.getElementById('receipt-viewer-close')!.focus();}
// Closing fades out for a moment (none with reduced motion); reopening during the fade cancels it.
var receiptViewerCloseTimer: ReturnType<typeof setTimeout> | null=null;
function closeReceiptViewer(){const viewer=document.getElementById('receipt-viewer');const finish=function(){receiptViewerCloseTimer=null;viewer!.classList.remove('closing');viewer!.hidden=true;document.getElementById('receipt-viewer-image')!.removeAttribute('src');};if(viewer!.hidden)return;const reduce=window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;if(reduce){finish();return;}clearTimeout(receiptViewerCloseTimer as number | undefined);viewer!.classList.add('closing');receiptViewerCloseTimer=setTimeout(finish,180);}
function stepReceiptViewer(delta: number){if(document.getElementById('receipt-viewer')!.classList.contains('closing'))return;const next=receiptViewer.index+delta;if(next<0||next>=receiptViewer.images.length)return;receiptViewer.index=next;renderReceiptViewer();}
function renderReceiptViewer(){const image=receiptViewer.images[receiptViewer.index];const count=receiptViewer.images.length;const status=document.getElementById('receipt-viewer-status');const img=document.getElementById('receipt-viewer-image');const showState=function(state: string){img!.hidden=state!=='done';status!.hidden=state==='done';status!.textContent=state==='failed'?t('server.imageLoadFailed'):t('receipt.loadingPhoto');};img!.hidden=true;img!.onload=null;img!.onerror=null;setReceiptImageSrc_(img as HTMLImageElement,image,function(state){if(state!=='done'){showState(state);return;}if((img! as HTMLImageElement).complete){showState((img! as HTMLImageElement).naturalWidth?'done':'failed');return;}showState('loading');img!.onload=function(){showState('done');};img!.onerror=function(){showState('failed');};});[receiptViewer.index-1,receiptViewer.index+1].forEach(function(position){const near=receiptViewer.images[position];if(near&&!near.previewUrl&&near.source)loadReceiptImage(near.source).then(function(url){near.previewUrl=url;},function(){});});document.getElementById('receipt-viewer-count')!.textContent=(receiptViewer.index+1)+'/'+count;const open=document.getElementById('receipt-viewer-open');open!.hidden=!image.url;if(image.url)(open! as HTMLAnchorElement).href=image.url;else open!.removeAttribute('href');(document.getElementById('receipt-viewer-prev')! as HTMLButtonElement | HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).disabled=receiptViewer.index===0;(document.getElementById('receipt-viewer-next')! as HTMLButtonElement | HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).disabled=receiptViewer.index===count-1;document.getElementById('receipt-viewer-prev')!.hidden=count<2;document.getElementById('receipt-viewer-next')!.hidden=count<2;}
function initializeReceiptViewer(){const viewer=document.getElementById('receipt-viewer');let startX: number | null=null;document.getElementById('receipt-viewer-close')!.addEventListener('click',closeReceiptViewer);document.getElementById('receipt-viewer-prev')!.addEventListener('click',function(){stepReceiptViewer(-1);});document.getElementById('receipt-viewer-next')!.addEventListener('click',function(){stepReceiptViewer(1);});viewer!.addEventListener('click',function(event){if(event.target===viewer)closeReceiptViewer();});viewer!.addEventListener('touchstart',function(event){startX=event.touches.length===1?event.touches[0].clientX:null;},{passive:true});viewer!.addEventListener('touchend',function(event){if(startX===null)return;const dx=event.changedTouches[0].clientX-startX;startX=null;if(Math.abs(dx)>40)stepReceiptViewer(dx<0?1:-1);});document.addEventListener('keydown',function(event){if(viewer!.hidden)return;if(event.key==='Escape')closeReceiptViewer();else if(event.key==='ArrowLeft')stepReceiptViewer(-1);else if(event.key==='ArrowRight')stepReceiptViewer(1);});}
async function showTransactionForm(item: ClientTransaction | null){showManualForm(item);const generation=formGeneration;/* A receipt whose images were all removed keeps its lines: it has no receiptUrl but was entered as a photo. */if(!item||(!item.receiptUrl&&item.inputMethod!=='photo')||item.installmentMonths>0)return;await loadSavedReceipt_(item,generation);}
// While the saved receipt loads, and after it fails to load, its photos and the save wait: a photo picked then would otherwise be sent as a new receipt, which the server refuses.
function setSavedReceiptLoad_(state: ''|'loading'|'failed'){const blocked=state!=='';const was=savedReceiptLoad!=='';savedReceiptLoad=state;['receipt-select','receipt-capture'].forEach(function(id){(document.getElementById(id) as HTMLButtonElement).disabled=blocked;});/* Without any business the form keeps its save off (showManualForm). */if(blocked||was)(document.getElementById('form-save') as HTMLButtonElement).disabled=blocked||!bootstrapData||!bootstrapData.businesses.length;const box=document.getElementById('receipt-load-error');if(box)box.hidden=state!=='failed';}
function loadSavedReceipt_(item: ClientTransaction,generation: number){savedReceiptItem=item;setSavedReceiptLoad_('loading');const loading=loadSavedReceiptDetail_(item,generation);savedReceiptLoading=loading;return loading;}
// Cast: a number is set to .value as before (the element turns it into text); String() would change the emitted code.
async function loadSavedReceiptDetail_(item: ClientTransaction,generation: number){/* A failed load is tried once more on its own before it is shown. */let result=await apiRequest('getTransactionDetail',[item.id]);if(generation!==formGeneration||appState.screen!=='form')return;if(!result||!result.ok)result=await apiRequest('getTransactionDetail',[item.id]);if(generation!==formGeneration||appState.screen!=='form')return;if(!result||!result.ok){setSavedReceiptLoad_('failed');return;}setSavedReceiptLoad_('');const detail=result.data;const state=typeof receiptStateFromSavedDetail==='function'?receiptStateFromSavedDetail(detail,item.businessId):null;if(!state){if(!detail.receipt&&item.receiptUrl)showSavedPhotoReference_(item);return;}editingTransaction=Object.assign({},item,{updatedAt:detail.receipt?detail.receipt.updatedAt:item.updatedAt});const savedUrls=receiptUrlList((detail.receipt&&detail.receipt.receiptUrl)||item.receiptUrl);const savedIds=receiptUrlList(detail.receipt&&detail.receipt.receiptFileId);const savedImages=savedUrls.map(function(url,index){return{fileId:savedIds.length===savedUrls.length?savedIds[index]:'',url:url,previewUrl:'',source:{transactionId:item.id,index:index}};});receiptImageState={images:savedImages,previewUrl:'',detailState:state,existingReceiptId:detail.receipt&&detail.receipt.id};/* A business picked while the lines were loading applies to them now. */if(typeof moveReceiptToSelectedBusiness_==='function')moveReceiptToSelectedBusiness_();(document.getElementById('form-amount')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value=((state.receiptSummary.paymentTotalSatang as number)/100) as unknown as string;renderReceiptPreview();renderReceiptDetails();}
async function viewSavedTransaction(){if(!savedTransaction)return;appState.businessId=savedTransaction.businessId;appState.anchorDate=savedTransaction.date;renderTabs();(document.getElementById('filter-from')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value=savedTransaction.date;(document.getElementById('filter-to')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value=savedTransaction.date;customListRange={from:savedTransaction.date,to:savedTransaction.date};dashboardStale=true;showScreen('transactions');}
async function submitManualForm(event: Event | { preventDefault(): void }){
  event.preventDefault();if(savedReceiptLoad)return;if(!formSubmitGuard.begin())return;/* Enter from a field: close the keyboard so the save bar and its result are visible. */if(touchInputDevice_()&&document.activeElement)(document.activeElement as HTMLElement).blur();
  const button=document.getElementById('form-save') as HTMLButtonElement;const errorBox=document.getElementById('form-errors')!;
  button.disabled=true;button.textContent=t('common.saving');clearSaveFailure();let saveStage='CLIENT_PAYLOAD_ERROR';
  try{
    const form=currentForm();const errors=validateTransactionForm(form);markPaymentMissing(Boolean(errors.paymentMethod));
    if(receiptImageState&&receiptImageState.detailState){const detailValidation=validateReceiptDetailState(receiptImageState.detailState,{categories:bootstrapData!.categories,type:form.type});Object.assign(errors,detailValidation.errors);renderReceiptFieldErrors(detailValidation.errors);}
    if(Object.keys(errors).length){renderSaveFailure({code:'VALIDATION_ERROR',message:validationErrorSummary(errors)});button.textContent=t('common.save');focusFirstFormError(errors);return;}
    errorBox.hidden=true;let result;
    if(editingTransaction){
      // The edit sends the payload without requestId and inputMethod, plus the version it edits.
      const patch=buildManualPayload(form,'') as Partial<TransactionPayload> & TransactionPatch;delete patch.requestId;delete patch.inputMethod;patch.expectedUpdatedAt=editingTransaction.updatedAt;
      if(receiptImageState&&receiptImageState.detailState)attachReceiptDetails(patch,receiptImageState.detailState);
      if(receiptImageState&&receiptImageState.base64&&!receiptImageState.existingReceiptId){receiptImagePayload_(patch,receiptNewImages_(receiptImageState) as ReceiptImage[]);if(receiptImageState.analysis){patch.aiConfidence=receiptImageState.analysis.confidence;patch.aiModel=receiptImageState.analysis.model||'';}}
      /* Saved receipt: send the kept file ids in order and the new images that follow them, only when they changed. */
      if(receiptImageState&&receiptImageState.existingReceiptId&&receiptImageState.imagesChanged)patch.receiptImages={keep:receiptImages_(receiptImageState).filter(function(image){return image.fileId;}).map(function(image){return image.fileId!;}),add:receiptNewImages_(receiptImageState) as ReceiptImage[]};
      if(typeof savingsUsePayload==='function')Object.assign(patch,savingsUsePayload(true));
      saveStage='NETWORK_ERROR';result=await apiRequest('updateTransaction',[editingTransaction.id,patch]);
    }else{
      draftRequestId=draftRequestIdFor(draftRequestId,function(){return crypto.randomUUID();});let payload=buildManualPayload(form,draftRequestId!);
      if(typeof attachReceiptPayload==='function')payload=attachReceiptPayload(payload,receiptImageState) as TransactionPayload;if(typeof savingsUsePayload==='function')Object.assign(payload,savingsUsePayload(false));saveStage='NETWORK_ERROR';result=await apiRequest('createTransaction',[payload]);
    }
    if(!result||!result.ok){const failure=renderSaveFailure(result&&result.error);button.textContent=failure.retryable?t('save.retry'):t('common.save');return;}
    saveStage='CLIENT_RESPONSE_ERROR';if(editingTransaction){button.textContent=t('save.done');showScreen('dashboard');await loadDashboard();return;}
    if(!isCreateSuccess(result)){const failure=renderSaveFailure({code:'CLIENT_RESPONSE_ERROR',message:t('save.badResponse')});button.textContent=t('common.save');return;}
    button.textContent=t('save.done');savedTransaction=savedTransactionTarget(result,form);renderSavedTransaction(savedTransaction);draftRequestId=null;if(typeof clearReceiptImage==='function')clearReceiptImage();showScreen('saved');
  }catch(error){const code=saveStage==='NETWORK_ERROR'?'NETWORK_ERROR':saveStage;const failure=renderSaveFailure({code:code,message:code==='NETWORK_ERROR'?t('error.network'):t('save.stageFailed')});button.textContent=failure.retryable?t('save.retry'):t('common.save');}
  finally{button.disabled=false;formSubmitGuard.end();}
}
function askDeleteFromForm(show: boolean){const ask=document.getElementById('form-delete-ask');ask!.hidden=!show;if(editingTransaction)document.getElementById('form-delete')!.hidden=show;(document.getElementById('form-delete-confirm') as HTMLButtonElement).disabled=false;if(show)setTimeout(function(){if(!ask!.hidden)ask!.scrollIntoView({block:'end',behavior:'auto'});},0);}
async function deleteFromForm(){if(!editingTransaction)return;(document.getElementById('form-delete-confirm') as HTMLButtonElement).disabled=true;const result=await apiRequest('deleteTransaction',[editingTransaction.id,editingTransaction.updatedAt]);if(!result.ok){(document.getElementById('form-delete-confirm') as HTMLButtonElement).disabled=false;const box=document.getElementById('form-errors');box!.hidden=false;box!.textContent=result.error.message;return;}showScreen('dashboard');await loadDashboard();}

function renderTabs() {
  const container = document.getElementById('business-tabs'); container!.textContent = '';
  [{ id: 'ALL', nameTh: t('common.all'), nameEn: t('common.all') }].concat(bootstrapData!.businesses).forEach(function (business) {
    const button = document.createElement('button'); button.textContent = localName(business.nameTh, business.nameEn);
    if (business.id !== 'ALL' && typeof businessColor === 'function') {
      const dot = document.createElement('span'); dot.className = 'business-dot'; dot.style.background = businessColor(business.id); button.prepend(dot);
    }
    button.setAttribute('aria-selected', String(appState.businessId === business.id));
    button.addEventListener('click', function () { appState.businessId = business.id; renderTabs(); reloadCurrentScreen(false); });
    container!.appendChild(button);
  });
  document.querySelectorAll('[data-range]').forEach(function (button) {
    button.setAttribute('aria-selected', String((button as HTMLElement).dataset.range === appState.range));
  });
}

function dashboardPeriodLabel(period: Dashboard["period"]) {
  if (period.range === 'week') return t('period.weekLabel', { month: localizeMonthLabel(period.label), from: period.from, to: period.to });
  return localizeMonthLabel(period.label);
}

function renderDashboard(data: Dashboard) {
  dashboardDataLoaded = true; setDashboardVisualState('ready');
  document.getElementById('period-label')!.textContent = dashboardPeriodLabel(data.period);
  document.getElementById('summary-income')!.textContent = formatMoney(data.summary.income);
  document.getElementById('summary-expense')!.textContent = formatMoney(data.summary.expense);
  const net = document.getElementById('summary-net'); net!.textContent = formatMoney(data.summary.net); net!.className = data.summary.net >= 0 ? 'income' : 'expense';
  renderDashboardBalances(data);
  const recent = document.getElementById('recent-list'); recent!.textContent = '';
  data.recent.forEach(function (item) {
    recent!.appendChild(transactionRowElement(item));
  });
  const categoryEmpty = document.getElementById('category-empty');
  const categoryChart = document.getElementById('category-chart');
  const recentEmpty = document.getElementById('recent-empty');
  if (categoryEmpty) categoryEmpty.hidden = data.byCategory.length > 0;
  if (categoryChart) categoryChart.hidden = data.byCategory.length === 0;
  if (recentEmpty) recentEmpty.hidden = data.recent.length > 0;
  if (typeof renderCharts === 'function') renderCharts(data, appState.businessId === 'ALL');
  setStatus('', '');
}

var dashboardRequestController = createDashboardRequestController(function (params) {
  return apiRequest('getDashboard', [params]);
}, function (result) {
  if (!canApplyDashboardResponse(appState.screen)) { dashboardStale = true; clearDashboardStatus(); return; }
  appState.loading = false;
  if (!result.ok) { appState.error = result.error.message; showDashboardError(result.error.message); return; }
  appState.error = null; renderDashboard(result.data);
}, function () {
  if (!canApplyDashboardResponse(appState.screen)) { dashboardStale = true; clearDashboardStatus(); return; }
  appState.loading = false;
  appState.error = t('status.loadFailed');
  showDashboardError(appState.error);
});

// With stored data for the same business and period, home shows it at once and the request only replaces it when it arrives.
function loadDashboard(isRefresh?: boolean) {
  const params = { businessId: appState.businessId, range: appState.range, anchorDate: appState.anchorDate };
  const key = dashboardCacheKey(params);
  const generation = dashboardCache.generation();
  const cached = isRefresh === true ? null : dashboardCache.get(key);
  if (cached) { appState.loading = false; renderDashboard(cached); }
  else { appState.loading = true; beginDashboardLoading(isRefresh === true); }
  return dashboardRequestController.request(params).then(function (result) {
    if (result && result.ok) dashboardCache.set(key, result.data, generation);
    return result;
  });
}

// Hand-typed list dates ({from, to}) that differ from the period; null while the list follows the period.
var customListRange: { from: string; to: string } | null = null;
function syncListDatesToPeriod() {
  customListRange = null;
  const bounds = periodBounds(appState.range, appState.anchorDate);
  (document.getElementById('filter-from')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value = bounds.from; (document.getElementById('filter-to')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value = bounds.to;
}
function renderPeriodLabel() {
  document.getElementById('period-label')!.textContent = appState.screen === 'transactions' && customListRange
    ? t('list.customRange', { from: displayDate(customListRange.from), to: displayDate(customListRange.to) })
    : periodLabelText(appState.range, appState.anchorDate);
}
function applyListFilters() {
  const from = (document.getElementById('filter-from')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value;
  const to = (document.getElementById('filter-to')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value;
  const bounds = periodBounds(appState.range, appState.anchorDate);
  customListRange = from === bounds.from && to === bounds.to ? null : { from: from, to: to };
  renderPeriodLabel();
  loadTransactions(0, true);
}

function reloadCurrentScreen(periodChanged: boolean) {
  // Every screen shares one period, so the list dates and the label follow it wherever it was moved.
  if (periodChanged) { syncListDatesToPeriod(); renderPeriodLabel(); }
  if (appState.screen === 'dashboard') scheduleDashboard();
  else if (appState.screen === 'transactions') { dashboardStale = true; loadTransactions(); }
  else if (appState.screen === 'profit') { dashboardStale = true; if (!periodChanged) loadProfitLoss(); }
  else if (appState.screen === 'savings') { dashboardStale = true; if (!periodChanged) openSavingsScreen(); }
  else dashboardStale = true;
}

// Cast: the scheduler passes DashboardParams, which loadDashboard ignores (it reads appState; isRefresh === true is false for an object).
var dashboardRequestScheduler = createDashboardRequestScheduler(loadDashboard as unknown as (params: DashboardParams) => void, setTimeout, clearTimeout);
function scheduleDashboard() {
  appState.loading = true; beginDashboardLoading(false);
  dashboardRequestController.invalidate();
  dashboardRequestScheduler.schedule({ businessId: appState.businessId, range: appState.range, anchorDate: appState.anchorDate });
}

async function startApp() {
  document.getElementById('add-transaction')!.hidden = true;
  setStatus('loading', t('status.loading'));
  // One call brings the masters and the first home data, read in one batchGet.
  const requested = { businessId: appState.businessId, range: appState.range, anchorDate: todayInAppTimezone() };
  const result = await apiRequest('getBootstrap', [{ dashboard: requested }]);
  if (!result.ok && result.error.code === 'SETUP_REQUIRED') { await showWelcome(); return; }
  if (!result.ok) { showStartupError(result.error); return; }
  document.getElementById('welcome')!.hidden = true; document.getElementById('app')!.dataset.screen = 'dashboard';
  document.getElementById('dashboard')!.hidden = false;
  document.getElementById('add-transaction')!.hidden = false;
  bootstrapData = result.data; document.getElementById('user-name')!.textContent = result.data.user.displayName;
  if (typeof setLanguage === 'function') setLanguage(result.data.language);
  // The page started on the default timezone's today; start again on the owner's.
  appState.anchorDate = todayInAppTimezone(); syncListDatesToPeriod(); applyCurrencyToForm();
  renderNavigation(); renderTabs();
  // The home data asked for with the default timezone's today serves only if the owner's today is the same day.
  const startup = result.data.dashboard;
  if (startup && startup.params.anchorDate === appState.anchorDate && startup.params.businessId === appState.businessId && startup.params.range === appState.range) applyStartupDashboard(startup);
  else await loadDashboard();
}

// After the owner saves another language: the fixed text changes at once (setLanguage) and the text built in code is
// built again: the menus and the period here, the other screens when they are next shown.
function applyAppLanguage(language: string) {
  setLanguage(language);
  if (bootstrapData) bootstrapData.language = i18nLanguage;
  applyCurrencyToForm(); renderNavigation(); renderTabs(); renderPeriodLabel();
  transactionCache.clear(); dashboardCache.clear(); dashboardStale = true;
}

// Shows the home data getBootstrap carried the way loadDashboard shows a response, and keeps it for a later visit.
function applyStartupDashboard(startup: NonNullable<Bootstrap['dashboard']>) {
  dashboardCache.set(dashboardCacheKey(startup.params), startup.data, dashboardCache.generation());
  if (!canApplyDashboardResponse(appState.screen)) { dashboardStale = true; return; }
  appState.loading = false; appState.error = null; renderDashboard(startup.data);
}

// The language the browser asks for, when the app has it; English otherwise (the welcome screen's first choice).
function browserLanguage(languages: readonly string[] | undefined): string {
  for (const tag of languages || []) {
    const base = String(tag || '').toLowerCase().split('-')[0];
    if (I18N_LANGUAGES.indexOf(base) >= 0) return base;
  }
  return 'en';
}

// No data yet (SETUP_REQUIRED): the welcome screen. The currency and the language are chosen here because the currency is
// fixed once there are transactions (M2 finding 4). Start makes the user's own data (startOpenPockets) and opens Home.
async function showWelcome() {
  document.getElementById('dashboard')!.hidden = true;
  document.getElementById('add-transaction')!.hidden = true;
  document.getElementById('bottom-nav')!.textContent = '';
  document.getElementById('settings-gear')!.hidden = true;
  document.getElementById('app')!.dataset.screen = 'welcome';
  const language = document.getElementById('welcome-language') as HTMLSelectElement;
  if (language.dataset.touched !== '1') language.value = browserLanguage(navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language]);
  setLanguage(language.value);
  setStatus('loading', t('status.loading'));
  const result = await apiRequest('getWelcome', []);
  if (!result.ok) { showStartupError(result.error); return; }
  setStatus('', '');
  const currency = document.getElementById('welcome-currency') as HTMLSelectElement;
  const chosen = currency.value;
  currency.textContent = '';
  result.data.currencies.forEach(function (item) { const option = document.createElement('option'); option.value = item.code; option.textContent = item.symbol + ' ' + item.code + ' — ' + item.name; currency.appendChild(option); });
  currency.value = chosen || (language.value === 'ja' ? 'JPY' : language.value === 'en' ? 'USD' : 'THB');
  welcomeData = result.data;
  renderWelcomeDetails();
  document.getElementById('welcome')!.hidden = false;
}

// The households shared with this user, each joined only by its own button (the owner's email shows who shares it), and
// how to be added to one. Drawn again when the language changes.
var welcomeData: WelcomeData | null = null;
function renderWelcomeDetails() {
  if (!welcomeData) return;
  const data = welcomeData;
  document.getElementById('welcome-member-note')!.textContent = t('welcome.memberNote', { email: data.email });
  const list = document.getElementById('welcome-household-list')!;
  list.textContent = '';
  data.households.forEach(function (item) {
    const row = document.createElement('article'); row.className = 'settings-row';
    const info = document.createElement('span'); info.textContent = t('welcome.householdOwner', { email: item.ownerEmail, date: item.createdAt });
    const join = document.createElement('button'); join.type = 'button'; join.className = 'primary'; join.textContent = t('welcome.join');
    join.addEventListener('click', function () { joinChosenHousehold(item.id, join, document.getElementById('welcome-status')!); });
    row.append(info, join); list.appendChild(row);
  });
  document.getElementById('welcome-households')!.hidden = data.households.length === 0;
}

var householdJoinPending = false;
async function joinChosenHousehold(id: string, button: HTMLButtonElement, status: HTMLElement) {
  if (householdJoinPending) return;
  householdJoinPending = true; button.disabled = true; status.textContent = t('welcome.joining');
  const result = await apiRequest('joinHousehold', [{ id: id }]);
  householdJoinPending = false; button.disabled = false;
  if (!result.ok) { status.textContent = result.error.message || t('welcome.failed'); return; }
  status.textContent = '';
  document.getElementById('account-screen')!.hidden = true;
  await startApp();
}

// My account: the households to switch between and the user's own AI key (every user, the owner too).
async function loadAccount() {
  const status = document.getElementById('account-ai-status')!;
  status.textContent = t('status.loading');
  const result = await apiRequest('getMyAccount', []);
  if (!result.ok) { status.textContent = result.error.message; return; }
  status.textContent = '';
  const data = result.data;
  const list = document.getElementById('account-household-list')!;
  list.textContent = '';
  data.households.forEach(function (item) {
    const row = document.createElement('article'); row.className = 'settings-row';
    const info = document.createElement('span'); info.textContent = item.mine ? t('account.mine', { date: item.createdAt }) : t('welcome.householdOwner', { email: item.ownerEmail, date: item.createdAt });
    row.appendChild(info);
    if (item.current) { const mark = document.createElement('strong'); mark.textContent = t('account.current'); row.appendChild(mark); }
    else { const use = document.createElement('button'); use.type = 'button'; use.className = 'secondary-button'; use.textContent = t('account.switch'); use.addEventListener('click', function () { joinChosenHousehold(item.id, use, status); }); row.appendChild(use); }
    list.appendChild(row);
  });
  const form = document.getElementById('account-ai-form')!;
  form.hidden = !data.ai;
  document.getElementById('account-ai-intro')!.textContent = data.ai ? t('account.aiKeyIntro', { provider: data.ai.label }) : t('account.aiNone');
  document.getElementById('account-ai-state')!.textContent = !data.ai ? '' : data.ai.registered ? t('account.aiRegistered', { last4: data.ai.last4 }) : t('account.aiNotRegistered');
}

var accountKeyPending = false;
async function submitAccountKey(event: Event) {
  event.preventDefault();
  if (accountKeyPending) return;
  const input = document.getElementById('account-ai-key') as HTMLInputElement;
  const button = document.getElementById('account-ai-save') as HTMLButtonElement;
  const status = document.getElementById('account-ai-status')!;
  accountKeyPending = true; button.disabled = true; status.textContent = t('common.saving');
  const result = await apiRequest('registerMyAiKey', [{ key: input.value }], 60000);
  accountKeyPending = false; button.disabled = false;
  if (!result.ok) { status.textContent = result.error.message; return; }
  input.value = '';
  await loadAccount();
}

var welcomeStartPending = false;
async function submitWelcome(event: Event) {
  event.preventDefault();
  if (welcomeStartPending) return;
  const button = document.getElementById('welcome-start') as HTMLButtonElement;
  const status = document.getElementById('welcome-status')!;
  welcomeStartPending = true; button.disabled = true; status.textContent = t('welcome.starting');
  const result = await apiRequest('startOpenPockets', [{ currency: (document.getElementById('welcome-currency') as HTMLSelectElement).value, language: (document.getElementById('welcome-language') as HTMLSelectElement).value }], 120000);
  welcomeStartPending = false; button.disabled = false;
  if (!result.ok) { status.textContent = result.error.message || t('welcome.failed'); return; }
  status.textContent = '';
  await startApp();
}

function showStartupError(error: unknown) {
  document.getElementById('dashboard')!.hidden = true;
  document.getElementById('add-transaction')!.hidden = true;
  document.getElementById('bottom-nav')!.textContent = '';
  document.getElementById('settings-gear')!.hidden = true;
  const status = document.getElementById('status');
  status!.hidden = false; status!.dataset.kind = 'error'; status!.textContent = error && (error as Error).message ? (error as Error).message : t('status.startFailed');
  const retry = document.createElement('button'); retry.type = 'button'; retry.textContent = t('common.retry');
  retry.addEventListener('click', startApp); status!.appendChild(retry);
}

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', function () {
    syncListDatesToPeriod();
    document.getElementById('apply-filters')!.addEventListener('click', applyListFilters);
    document.getElementById('add-transaction')!.addEventListener('click', function(){showManualForm(null);});
    document.getElementById('welcome-form')!.addEventListener('submit',submitWelcome);document.getElementById('welcome-language')!.addEventListener('change',function(event){const select=event.target as HTMLSelectElement;select.dataset.touched='1';setLanguage(select.value);renderWelcomeDetails();});const accountChip=document.getElementById('user-name')!;accountChip.addEventListener('click',function(){if(bootstrapData)showScreen('account');});accountChip.addEventListener('keydown',function(event){if((event.key==='Enter'||event.key===' ')&&bootstrapData){event.preventDefault();showScreen('account');}});document.getElementById('account-ai-form')!.addEventListener('submit',submitAccountKey);
    initializeFormFieldFocus_();document.getElementById('transaction-form')!.addEventListener('change',renderFormChoices);if(typeof renderSavingsUse==='function'){document.getElementById('transaction-form')!.addEventListener('change',renderSavingsUse);document.getElementById('transaction-form')!.addEventListener('input',renderSavingsUse);}document.getElementById('form-date-today')!.addEventListener('click',function(){setFormFieldValue('form-date',todayInAppTimezone());});document.getElementById('form-date-yesterday')!.addEventListener('click',function(){setFormFieldValue('form-date',yesterdayOf(todayInAppTimezone()));});
    document.getElementById('form-business')!.addEventListener('change',refreshFormCategories);if(typeof moveReceiptToSelectedBusiness_==='function')document.getElementById('form-business')!.addEventListener('change',moveReceiptToSelectedBusiness_);document.getElementById('form-type')!.addEventListener('change',refreshFormCategories);
    ['form-type','form-payment','form-installment'].forEach(function(id){document.getElementById(id)!.addEventListener('change',refreshInstallmentFields);});document.getElementById('form-installment-months')!.addEventListener('input',function(event){(event.target! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value=(event.target! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value.replace(/[^0-9]/g,'');});
    document.getElementById('transaction-form')!.addEventListener('submit',submitManualForm);document.getElementById('settings-gear')!.addEventListener('click',function(){delete (document.getElementById('general-language') as HTMLSelectElement).dataset.touched;showScreen('settings');});document.getElementById('form-cancel')!.addEventListener('click',function(){formGeneration+=1;clearReceiptImage();showScreen('dashboard');});document.getElementById('form-delete')!.addEventListener('click',function(){askDeleteFromForm(true);});document.getElementById('form-delete-cancel')!.addEventListener('click',function(){askDeleteFromForm(false);});document.getElementById('form-delete-confirm')!.addEventListener('click',deleteFromForm);
    document.getElementById('saved-view-transaction')!.addEventListener('click',viewSavedTransaction);document.getElementById('saved-add-another')!.addEventListener('click',function(){showManualForm(null);});
    if(typeof initializeReceiptUi==='function')initializeReceiptUi();initializeReceiptViewer();
    if(typeof initializeSettingsUi==='function')initializeSettingsUi();
    if(typeof initializeProfitLossUi==='function')initializeProfitLossUi();
    document.getElementById('profit-prev')!.addEventListener('click',function(){appState.profitMonth=shiftAnchor(appState.profitMonth+'-01','day',-1).slice(0,7);loadProfitLoss();});
    document.getElementById('profit-next')!.addEventListener('click',function(){appState.profitMonth=shiftAnchor(appState.profitMonth+'-01','day',1).slice(0,7);loadProfitLoss();});
    document.getElementById('range-tabs')!.addEventListener('click', function (event) { if ((event.target! as HTMLElement).dataset.range) { appState.range = (event.target! as HTMLElement).dataset.range as ClientAppState['range']; renderTabs(); reloadCurrentScreen(true); } });
    document.getElementById('period-prev')!.addEventListener('click', function () { appState.anchorDate = shiftAnchor(appState.anchorDate, appState.range, -1); reloadCurrentScreen(true); });
    document.getElementById('period-next')!.addEventListener('click', function () { appState.anchorDate = shiftAnchor(appState.anchorDate, appState.range, 1); reloadCurrentScreen(true); });
    startApp();
  });
}
