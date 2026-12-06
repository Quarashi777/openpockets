function createInitialState(today: string): ClientAppState {
  return { businessId: 'ALL', range: 'day', anchorDate: today, profitMonth: today.slice(0, 7), profitView: 'summary', screen: 'dashboard', loading: false, error: null };
}

function navigationForRole(role: string) {
  const items = ['หน้าหลัก', 'รายการ', 'สรุป'];
  if (role === 'owner') items.push('ตั้งค่า');
  return items;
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
  if (form.requirePayment && !form.paymentMethod) errors.paymentMethod = 'กรุณาเลือกวิธีชำระเงิน';
  if (!form.businessId || form.businessId === 'ALL') errors.businessId = 'กรุณาเลือกบัญชี';
  if (!form.date) errors.date = 'กรุณาเลือกวันที่';
  if (!form.amount || Number(form.amount) <= 0) errors.amount = 'กรุณากรอกจำนวนเงิน';
  if (!form.categoryId) errors.categoryId = 'กรุณาเลือกหมวดหมู่';
  if (installmentRequested(form) && !(/^\d+$/.test(form.installmentMonths!) && Number(form.installmentMonths) >= 2 && Number(form.installmentMonths) <= 36)) errors.installmentMonths = 'กรุณากรอกจำนวนเดือนผ่อนชำระ 2–36';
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
function validationErrorSummary(errors: FormErrors){return 'กรุณาตรวจสอบ: '+Array.from(new Set(Object.keys(errors).map(function(key){return errors[key];}))).join(' · ');}
function saveFailurePresentation(error: Partial<ApiError> | null | undefined,stageOverride: string){const value=error||{};const stages: Record<string, string>={RECEIPT_STORAGE_ACCESS:'บันทึกรูปใบเสร็จ',RECEIPT_STORAGE_QUOTA:'บันทึกรูปใบเสร็จ',NETWORK_ERROR:'เชื่อมต่อเซิร์ฟเวอร์',VALIDATION_ERROR:'ตรวจสอบข้อมูล',SCHEMA_UPDATE_REQUIRED:'ตรวจสอบโครงสร้างข้อมูล',DATA_ACCESS_DENIED:'ตรวจสอบสิทธิ์',AUTHORIZATION_REQUIRED:'ตรวจสอบสิทธิ์',INTERNAL_ERROR:'บันทึกข้อมูล',CLIENT_PAYLOAD_ERROR:'เตรียมข้อมูลบันทึก',CLIENT_RESPONSE_ERROR:'ประมวลผลผลบันทึก'};const code=value.code||'INTERNAL_ERROR';const stage=stageOverride||stages[code]||'บันทึกข้อมูล';const detail=value.message||'ไม่สามารถบันทึกรายการได้ กรุณาลองอีกครั้ง';return{message:'ขั้นตอน: '+stage+' · '+detail+' ('+code+')',stage:stage,code:code,retryable:['NETWORK_ERROR','INTERNAL_ERROR'].indexOf(code)>=0};}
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
  document.getElementById('form-amount-unit')!.textContent = currency.unit;
}

function apiFailureResponse(error: unknown) {
  const detail = String(error && (error as Error).message || '');
  if (/authori[sz]ation.*required|oauth/i.test(detail)) return { ok:false,error:{code:'AUTHORIZATION_REQUIRED',message:'กรุณาอนุญาตการเข้าถึงด้วยบัญชี Google แล้วลองอีกครั้ง'} };
  if (/permission|access denied|insufficient/i.test(detail)) return { ok:false,error:{code:'DATA_ACCESS_DENIED',message:'บัญชีนี้ไม่มีสิทธิ์เข้าถึงข้อมูล กรุณาติดต่อเจ้าของ'} };
  return { ok:false,error:{code:'NETWORK_ERROR',message:'ไม่สามารถเชื่อมต่อได้ กรุณาลองอีกครั้ง'} };
}

function emptyResponseFailure() {
  return { ok: false, error: { code: 'EMPTY_RESPONSE', message: 'ไม่ได้รับข้อมูลตอบกลับจากเซิร์ฟเวอร์' } };
}

var apiRequestTimeoutMs = 30000;

// Settings writes are included because the list shows business, category and user names.
var transactionWriteApis = ['createTransaction', 'updateTransaction', 'deleteTransaction', 'createBusiness', 'archiveBusiness', 'createCategory', 'updateCategory', 'archiveCategory', 'createUser', 'updateUser'];

function apiRequest<K extends keyof ClientApi>(name: K, args?: Parameters<ClientApi[K]>, timeoutMs?: number): Promise<ReturnType<ClientApi[K]>> {
  const call = new Promise<ReturnType<ClientApi[K]>>(function (resolve) {
    (google.script.run.withSuccessHandler(function (result) { resolve((result == null ? emptyResponseFailure() : result) as ReturnType<ClientApi[K]>); }).withFailureHandler(function (error) { resolve(apiFailureResponse(error) as ReturnType<ClientApi[K]>); })[name] as (...args: unknown[]) => void).apply(null, (args || []) as unknown[]);
  }).catch(function (error) { return apiFailureResponse(error) as ReturnType<ClientApi[K]>; });
  // Any settled write drops the stored lists, even a failed one: a lost response may still have changed the sheet.
  if (transactionWriteApis.indexOf(name) >= 0) call.then(function () { transactionCache.clear(); dashboardCache.clear(); });
  if (!timeoutMs) return call;
  return new Promise<ReturnType<ClientApi[K]>>(function (resolve) {
    const timer = setTimeout(function () { resolve(({ ok: false, error: { code: 'TIMEOUT', message: 'ใช้เวลานานเกินไป' } }) as ReturnType<ClientApi[K]>); }, timeoutMs);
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

var PERIOD_MONTHS_TH = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
// Same text as dashboardPeriodLabel(getDashboard().period), built from the client state so it never waits for the server.
function periodLabelText(range: string, anchorDate: string) {
  const parts = anchorDate.split('-').map(Number);
  if (range === 'month') return String(parts[0]);
  const bounds = periodBounds(range, anchorDate);
  return dashboardPeriodLabel({ range: range, label: PERIOD_MONTHS_TH[parts[1] - 1] + ' ' + parts[0], from: bounds.from, to: bounds.to });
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
  setStatus('loading', state === 'refreshing' ? 'กำลังอัปเดตข้อมูล…' : 'กำลังโหลดข้อมูล…');
  document.getElementById('status')!.dataset.owner = 'dashboard';
}

function showDashboardError(message: string) {
  setDashboardVisualState('error');
  const status = document.getElementById('status');
  status!.textContent = message;
  const retry = document.createElement('button');
  retry.type = 'button'; retry.textContent = 'ลองอีกครั้ง';
  retry.addEventListener('click', function () { loadDashboard(true); });
  status!.appendChild(retry);
  status!.hidden = false;
}

function renderNavigation() {
  const nav = document.getElementById('bottom-nav'); nav!.textContent = '';
  const screens = ['dashboard', 'transactions', 'profit', 'settings'];
  navigationForRole(bootstrapData!.user.role).forEach(function (label, index) {
    const button = document.createElement('button'); button.textContent = label; button.dataset.screen = screens[index];
    nav!.appendChild(button);
    button.addEventListener('click', function () { if (index === 0) showScreen('dashboard'); else if (index === 1) showScreen('transactions'); else if (index === 2) showScreen('profit'); else if(index===3)showScreen('settings'); });
    if (index === 1) {
      const add = document.createElement('button'); add.id = 'bottom-add-transaction'; add.className = 'nav-add'; add.type = 'button'; add.textContent = '＋ เพิ่ม'; add.setAttribute('aria-label', 'เพิ่มรายการ');
      add.addEventListener('click', function () { showManualForm(null); }); nav!.appendChild(add);
    }
  });
  updateNavigationState_();
}

function updateNavigationState_() {
  const activeScreen = appState.screen === 'form' || appState.screen === 'saved' ? 'transactions' : appState.screen;
  document.querySelectorAll('#bottom-nav button').forEach(function (button) {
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
  document.getElementById('profit-screen')!.hidden = screen !== 'profit';
  document.getElementById('settings-screen')!.hidden = screen !== 'settings';
  updateNavigationState_();
  renderPeriodLabel();
  // A home request still waiting for its short delay would put its loading message on this screen; home reloads on return.
  if (screen !== 'dashboard' && dashboardRequestScheduler.cancel()) { dashboardStale = true; clearDashboardStatus(); }
  if (screen === 'dashboard' && dashboardStale) { dashboardStale = false; loadDashboard(); }
  if (screen === 'transactions') loadTransactions();
  if (screen === 'profit') loadProfitLoss();
  if (screen === 'settings') loadSettings();
}

// Lists already fetched, kept in memory only. A request started before clear() cannot be stored once a write has happened.
var TRANSACTION_CACHE_TTL_MS = 5 * 60 * 1000;
function createTransactionCache<T>(ttlMs: number, now: () => number) {
  var entries: Record<string, { data: T; storedAt: number }> = {};
  var generation = 0;
  return {
    key: function (userEmail: string, query: Partial<ListTransactionsParams>) { return JSON.stringify([userEmail, query.businessId, query.from, query.to, query.type, query.categoryId, query.limit, query.offset]); },
    get: function (key: string): T | null {
      var entry = entries[key];
      if (!entry) return null;
      if (now() - entry.storedAt >= ttlMs) { delete entries[key]; return null; }
      return entry.data;
    },
    set: function (key: string, data: T, requestGeneration: number) { if (requestGeneration === generation) entries[key] = { data: data, storedAt: now() }; },
    clear: function () { entries = {}; generation += 1; },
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
  const all = document.createElement('option'); all.value = ''; all.textContent = 'ทั้งหมด'; select!.appendChild(all);
  const type = (document.getElementById('filter-type')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value;
  const categories = bootstrapData!.categories.filter(function (item) { return (appState.businessId === 'ALL' || item.businessId === appState.businessId) && (!type || item.type === type); });
  const nameCounts = categories.reduce(function (counts, item) { counts[item.nameTh] = (counts[item.nameTh] || 0) + 1; return counts; }, {} as Record<string, number>);
  const businessNames = bootstrapData!.businesses.reduce(function (names, item) { names[item.id] = item.nameTh; return names; }, {} as Record<string, string>);
  categories.forEach(function (item) {
    const suffix = appState.businessId === 'ALL' && nameCounts[item.nameTh] > 1 ? ' · ' + (businessNames[item.businessId] || item.businessId) : '';
    const option = document.createElement('option'); option.value = item.id; option.textContent = item.nameTh + suffix; select!.appendChild(option);
  });
  (select! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value = Array.from((select! as HTMLSelectElement).options).some(function (option) { return option.value === selected; }) ? selected : '';
}
function showTransactionsError(detail: string, retryOffset: number) {
  setStatus('error', 'ไม่สามารถโหลดรายการได้ กรุณาลองอีกครั้ง (' + detail + ')');
  const retry = document.createElement('button');
  retry.type = 'button'; retry.textContent = 'ลองอีกครั้ง';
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
    setStatus('loading', 'กำลังโหลดข้อมูล...');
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
  setStatus('', data.items.length ? '' : 'ยังไม่มีข้อมูลในช่วงนี้');
  // The same pager is rendered above and below the list; only the bottom one keeps the button ids.
  ([['transaction-pager-top', false], ['transaction-pager', true]] as [string, boolean][]).forEach(function (target) {
    const pager = document.getElementById(target[0]);
    if (!pager) return;
    pager.textContent = '';
    // One page only: both buttons would be disabled, so the pager is not shown.
    pager.hidden = transactionOffset === 0 && data.total <= 50;
    ([['transactions-prev', 'ก่อนหน้า', -50, transactionOffset === 0], ['transactions-next', 'ถัดไป', 50, transactionOffset + 50 >= data.total]] as [string, string, number, boolean][]).forEach(function (item) {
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
  const receiptUrl = item.receiptUrl || item.installmentReceiptUrl;
  if (receiptUrl) {
    const receipt = document.createElement('a'); receipt.className = 'receipt-action'; receipt.href = receiptUrl; receipt.target = '_blank'; receipt.rel = 'noopener noreferrer'; receipt.textContent = 'ดูใบเสร็จ';
    receipt.addEventListener('click', function (event) { event.stopPropagation(); });
    row.append(receipt);
  }
  return row;
}

function transactionDisplayDetail(item: ClientTransaction) {
  const tax = item.receiptTaxSatang > 0 ? 'ภาษีในใบเสร็จ ' + formatMoney(item.receiptTaxSatang / 100) : '';
  return [item.productName, item.categoryNameTh, item.businessNameTh, tax].filter(Boolean).join(' · ');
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
// A photo saved without analysis has no receipts row, so no editable preview: show the saved image read-only, as installments do.
function showSavedPhotoReference_(item: ClientTransaction){const link=document.getElementById('receipt-reference') as HTMLAnchorElement;link.hidden=false;link.href=item.receiptUrl;setReceiptImageSrc_(document.getElementById('receipt-reference-image') as HTMLImageElement,{source:{transactionId:item.id}});document.getElementById('receipt-reference-label')!.textContent='ใบเสร็จ (ดูอย่างเดียว)';}
function renderInstallmentReceipt(item: ClientTransaction | null){const locked=Boolean(item&&item.installmentMonths>0);const reference=locked?item!.receiptUrl||item!.installmentReceiptUrl||'':'';const link=document.getElementById('receipt-reference') as HTMLAnchorElement;link.hidden=!reference;if(reference){link.href=reference;setReceiptImageSrc_(document.getElementById('receipt-reference-image') as HTMLImageElement,{source:{transactionId:item!.id}});document.getElementById('receipt-reference-label')!.textContent=item!.receiptUrl?'ใบเสร็จ (ดูอย่างเดียว)':'ใบเสร็จของงวดที่ 1 (ดูอย่างเดียว)';}/* A saved photo cannot be replaced yet: hide picking a new one for any transaction that has one. */const savedPhoto=Boolean(item&&item.receiptUrl);['receipt-select','receipt-capture'].forEach(function(id){document.getElementById(id)!.hidden=locked||savedPhoto;});}
function refreshInstallmentFields(){const form=currentForm();document.getElementById('form-installment-field')!.hidden=!installmentAvailable(form);document.getElementById('form-installment-months-field')!.hidden=!installmentRequested(form);}
// The chips only draw the hidden selects, which stay the form's single source of values.
function renderChoiceChips(selectId: string,aiValue?: string | null){const select=document.getElementById(selectId);const group=document.getElementById(selectId+'-chips');const options=Array.from((select! as HTMLSelectElement).options);const key=JSON.stringify(options.map(function(option){return[option.value,option.textContent];}));if(group!.dataset.options!==key){group!.dataset.options=key;group!.textContent='';options.forEach(function(option){if(!option.value){if(option.disabled){const note=document.createElement('small');note.className='muted';note.textContent=option.textContent;group!.appendChild(note);}return;}const chip=document.createElement('button');chip.type='button';chip.className='choice-chip';chip.dataset.value=option.value;chip.textContent=option.textContent;chip.addEventListener('click',function(){const same=(select! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value===option.value;if(same&&selectId!=='form-payment')return;setFormFieldValue(selectId,same?'':option.value);});group!.appendChild(chip);});}Array.from(group!.querySelectorAll('button')).forEach(function(chip){chip.setAttribute('aria-pressed',String(chip.dataset.value===(select! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value));chip.classList.toggle('ai-picked',Boolean(aiValue)&&chip.dataset.value===aiValue);});}
function setFormFieldValue(id: string,value: string | number){const field=document.getElementById(id);(field! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value=value as string;field!.dispatchEvent(new Event('change',{bubbles:true}));}
function yesterdayOf(date: string){return new Date(Date.parse(date+'T00:00:00Z')-86400000).toISOString().slice(0,10);}
function renderDateChoice(){const date=formValue('form-date');const today=todayInAppTimezone();const receiptDate=typeof receiptImageState!=='undefined'&&receiptImageState?receiptImageState.dateFromReceipt:'';document.getElementById('form-date-today')!.setAttribute('aria-pressed',String(date===today));document.getElementById('form-date-yesterday')!.setAttribute('aria-pressed',String(date===yesterdayOf(today)));const source=document.getElementById('form-date-source');source!.textContent=receiptDate&&date===receiptDate?'จากใบเสร็จ':(date===today?'วันนี้':'');source!.hidden=!source!.textContent;}
function renderFormChoices(){const analysis=typeof receiptImageState!=='undefined'&&receiptImageState?receiptImageState.analysis:null;if(formValue('form-payment'))markPaymentMissing(false);renderChoiceChips('form-payment');renderChoiceChips('form-type');renderChoiceChips('form-business');renderChoiceChips('form-category',analysis&&analysis.categoryId);renderDateChoice();/* A change to these during analysis would discard its result. */const analyzing=typeof receiptImageState!=='undefined'&&Boolean(receiptImageState)&&receiptImageState!.analysisStatus==='analyzing';document.querySelectorAll('#form-type-chips button,#form-category-chips button,#form-date-today,#form-date-yesterday,#form-date').forEach(function(control){(control as HTMLButtonElement | HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).disabled=analyzing;});}
// iOS keeps the layout viewport at full height under the keyboard, so sticky and fixed bars cannot sit above it: they are hidden while a field has focus.
function touchInputDevice_(){return window.matchMedia('(hover:none) and (pointer:coarse)').matches;}
function isKeyboardField_(element: Element | null){return Boolean(element)&&/^(TEXTAREA|SELECT)$/.test(element!.tagName)||(Boolean(element)&&element!.tagName==='INPUT'&&!/^(checkbox|radio|file)$/.test((element as HTMLInputElement).type));}
function syncFormFieldFocus_(){const active=document.activeElement;document.getElementById('app')!.classList.toggle('form-field-focused',appState.screen==='form'&&isKeyboardField_(active)&&document.getElementById('transaction-form')!.contains(active));}
function initializeFormFieldFocus_(){const form=document.getElementById('transaction-form');let pending: ReturnType<typeof setTimeout> | null=null;form!.addEventListener('focusin',function(){clearTimeout(pending as number | undefined);syncFormFieldFocus_();});/* WebKit sends no focusout when a re-render removes the focused field. */new MutationObserver(syncFormFieldFocus_).observe(document.getElementById('receipt-details')!,{childList:true,subtree:true});/* The delay lets focus land on the next field first, so moving between fields never shows the bars. */form!.addEventListener('focusout',function(){clearTimeout(pending as number | undefined);pending=setTimeout(syncFormFieldFocus_,100);});}
function refreshFormCategories(){const select=document.getElementById('form-category');const selected=(select! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value;select!.textContent='';const blank=document.createElement('option');blank.value='';blank.textContent='กรุณาเลือก';select!.appendChild(blank);categoriesForForm(bootstrapData!.categories,formValue('form-business'),formValue('form-type')).forEach(function(item){const option=document.createElement('option');option.value=item.id;option.textContent=item.nameTh;select!.appendChild(option);});(select! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value=selected;}
function showManualForm(item: ClientTransaction | null){formGeneration+=1;if(typeof clearReceiptImage==='function')clearReceiptImage();document.getElementById('form-errors')!.hidden=true;clearSaveFailure();markPaymentMissing(false);(document.getElementById('form-save')! as HTMLButtonElement | HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).disabled=false;document.getElementById('form-save')!.textContent='บันทึก';editingTransaction=item||null;if(!item)draftRequestId=draftRequestIdFor(null,function(){return crypto.randomUUID();});showScreen('form');const business=document.getElementById('form-business');business!.textContent='';const hasBusinesses=bootstrapData!.businesses.length>0;(business! as HTMLButtonElement | HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).disabled=!hasBusinesses;if(!hasBusinesses){const empty=document.createElement('option');empty.value='';empty.textContent='กรุณาลงทะเบียนบัญชีในหน้าตั้งค่า';empty.disabled=true;business!.appendChild(empty);(document.getElementById('form-save')! as HTMLButtonElement | HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).disabled=true;}bootstrapData!.businesses.forEach(function(item){const option=document.createElement('option');option.value=item.id;option.textContent=item.nameTh;business!.appendChild(option);});(document.getElementById('form-type')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value=item?item.type:'expense';(business! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value=item?item.businessId:(bootstrapData!.businesses.some(function(entry){return entry.id===appState.businessId;})?appState.businessId:(hasBusinesses?bootstrapData!.businesses[0].id:''));(document.getElementById('form-date')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value=item?item.date:todayInAppTimezone();(document.getElementById('form-amount')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value=(item?item.amount:'') as string;(document.getElementById('form-vendor')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value=item?item.vendor:'';(document.getElementById('form-payment')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value=item?item.paymentMethod:'';(document.getElementById('form-note')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value=item?item.note:'';(document.getElementById('form-installment')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value='no';(document.getElementById('form-installment-months')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value='';refreshInstallmentFields();renderInstallmentReceipt(item);refreshFormCategories();(document.getElementById('form-category')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value=item?item.categoryId:'';document.getElementById('form-delete')!.hidden=!item;document.getElementById('form-title')!.textContent=item?'แก้ไขรายการ':'เพิ่มรายการ';renderFormChoices();}
function renderSavedTransaction(target: { id: string; businessId: string; date: string; amount: number }){const business=bootstrapData!.businesses.find(function(item){return item.id===target.businessId;});document.getElementById('saved-transaction-summary')!.textContent=target.date+' · '+(business?business.nameTh:target.businessId)+' · '+formatMoney(target.amount);}
// Drive file links (…/file/d/<id>/view or ?id=<id>) open a viewer page; the thumbnail endpoint returns the image itself.
// Saved images come through getReceiptImage: iOS blocks the third-party Google cookies a direct drive.google.com image needs.
// Each image loads once, only when a thumbnail shows it.
var receiptImageCache: Record<string, Promise<string>> = {};
function loadReceiptImage(source: ReceiptImageParams): Promise<string> {const key=source.transactionId;if(!receiptImageCache[key])receiptImageCache[key]=apiRequest('getReceiptImage',[{transactionId:source.transactionId}],60000).then(function(result){if(!result||!result.ok||!result.data){delete receiptImageCache[key];throw new Error('image');}return 'data:'+result.data.mimeType+';base64,'+result.data.base64;});return receiptImageCache[key];}
// image: { previewUrl } for a picked image, or { source: { transactionId } } for a saved one.
function setReceiptImageSrc_(img: HTMLImageElement, image: { previewUrl?: string; source?: ReceiptImageParams }){if(image.previewUrl){img.src=image.previewUrl;return;}img.removeAttribute('src');if(!image.source)return;const token={};(img as HTMLImageElement & { receiptImageToken?: object }).receiptImageToken=token;loadReceiptImage(image.source).then(function(url){image.previewUrl=url;if((img as HTMLImageElement & { receiptImageToken?: object }).receiptImageToken!==token)return;img.src=url;},function(){});}
// Cast: a number is set to .value as before (the element turns it into text); String() would change the emitted code.
async function showTransactionForm(item: ClientTransaction | null){showManualForm(item);const generation=formGeneration;if(!item||!item.receiptUrl||item.installmentMonths>0)return;const result=await apiRequest('getTransactionDetail',[item.id]);if(generation!==formGeneration||appState.screen!=='form')return;if(!result||!result.ok){const box=document.getElementById('form-errors');box!.hidden=false;box!.textContent=result&&result.error?result.error.message:'ไม่สามารถโหลดใบเสร็จได้';return;}const detail=result.data;const state=typeof receiptStateFromSavedDetail==='function'?receiptStateFromSavedDetail(detail,item.businessId):null;if(!state){if(!detail.receipt)showSavedPhotoReference_(item);return;}editingTransaction=Object.assign({},item,{updatedAt:detail.receipt?detail.receipt.updatedAt:item.updatedAt});receiptImageState={previewUrl:'',source:{transactionId:item.id},detailState:state,existingReceiptId:detail.receipt&&detail.receipt.id};/* A business picked while the lines were loading applies to them now. */if(typeof moveReceiptToSelectedBusiness_==='function')moveReceiptToSelectedBusiness_();(document.getElementById('form-amount')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value=((state.receiptSummary.paymentTotalSatang as number)/100) as unknown as string;renderReceiptPreview();renderReceiptDetails();}
async function viewSavedTransaction(){if(!savedTransaction)return;appState.businessId=savedTransaction.businessId;appState.anchorDate=savedTransaction.date;renderTabs();(document.getElementById('filter-from')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value=savedTransaction.date;(document.getElementById('filter-to')! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value=savedTransaction.date;customListRange={from:savedTransaction.date,to:savedTransaction.date};dashboardStale=true;showScreen('transactions');}
async function submitManualForm(event: Event | { preventDefault(): void }){
  event.preventDefault();if(!formSubmitGuard.begin())return;/* Enter from a field: close the keyboard so the save bar and its result are visible. */if(touchInputDevice_()&&document.activeElement)(document.activeElement as HTMLElement).blur();
  const button=document.getElementById('form-save') as HTMLButtonElement;const errorBox=document.getElementById('form-errors')!;
  button.disabled=true;button.textContent='กำลังบันทึก...';clearSaveFailure();let saveStage='CLIENT_PAYLOAD_ERROR';
  try{
    const form=currentForm();const errors=validateTransactionForm(form);markPaymentMissing(Boolean(errors.paymentMethod));
    if(receiptImageState&&receiptImageState.detailState){const detailValidation=validateReceiptDetailState(receiptImageState.detailState,{categories:bootstrapData!.categories,type:form.type});Object.assign(errors,detailValidation.errors);renderReceiptFieldErrors(detailValidation.errors);}
    if(Object.keys(errors).length){renderSaveFailure({code:'VALIDATION_ERROR',message:validationErrorSummary(errors)});button.textContent='บันทึก';focusFirstFormError(errors);return;}
    errorBox.hidden=true;let result;
    if(editingTransaction){
      // The edit sends the payload without requestId and inputMethod, plus the version it edits.
      const patch=buildManualPayload(form,'') as Partial<TransactionPayload> & TransactionPatch;delete patch.requestId;delete patch.inputMethod;patch.expectedUpdatedAt=editingTransaction.updatedAt;
      if(receiptImageState&&receiptImageState.detailState)attachReceiptDetails(patch,receiptImageState.detailState);
      if(receiptImageState&&receiptImageState.base64&&!receiptImageState.existingReceiptId){patch.image={base64:receiptImageState.base64,mimeType:receiptImageState.mimeType!};if(receiptImageState.analysis){patch.aiConfidence=receiptImageState.analysis.confidence;patch.aiModel=receiptImageState.analysis.model||'';}}
      saveStage='NETWORK_ERROR';result=await apiRequest('updateTransaction',[editingTransaction.id,patch]);
    }else{
      draftRequestId=draftRequestIdFor(draftRequestId,function(){return crypto.randomUUID();});let payload=buildManualPayload(form,draftRequestId!);
      if(typeof attachReceiptPayload==='function')payload=attachReceiptPayload(payload,receiptImageState);saveStage='NETWORK_ERROR';result=await apiRequest('createTransaction',[payload]);
    }
    if(!result||!result.ok){const failure=renderSaveFailure(result&&result.error);button.textContent=failure.retryable?'บันทึกไม่สำเร็จ — ลองอีกครั้ง':'บันทึก';return;}
    saveStage='CLIENT_RESPONSE_ERROR';if(editingTransaction){button.textContent='บันทึกสำเร็จ';showScreen('dashboard');await loadDashboard();return;}
    if(!isCreateSuccess(result)){const failure=renderSaveFailure({code:'CLIENT_RESPONSE_ERROR',message:'การตอบกลับหลังบันทึกไม่สมบูรณ์'});button.textContent='บันทึก';return;}
    button.textContent='บันทึกสำเร็จ';savedTransaction=savedTransactionTarget(result,form);renderSavedTransaction(savedTransaction);draftRequestId=null;if(typeof clearReceiptImage==='function')clearReceiptImage();showScreen('saved');
  }catch(error){const code=saveStage==='NETWORK_ERROR'?'NETWORK_ERROR':saveStage;const failure=renderSaveFailure({code:code,message:code==='NETWORK_ERROR'?'ไม่สามารถเชื่อมต่อได้ กรุณาลองอีกครั้ง':'ไม่สามารถดำเนินการบันทึกในขั้นตอนนี้ได้'});button.textContent=failure.retryable?'บันทึกไม่สำเร็จ — ลองอีกครั้ง':'บันทึก';}
  finally{button.disabled=false;formSubmitGuard.end();}
}
async function deleteFromForm(){if(!editingTransaction||!confirm('ต้องการลบรายการนี้ใช่หรือไม่?'))return;const result=await apiRequest('deleteTransaction',[editingTransaction.id,editingTransaction.updatedAt]);if(!result.ok){const box=document.getElementById('form-errors');box!.hidden=false;box!.textContent=result.error.message;return;}showScreen('dashboard');await loadDashboard();}

function renderTabs() {
  const container = document.getElementById('business-tabs'); container!.textContent = '';
  [{ id: 'ALL', nameTh: 'ทั้งหมด' }].concat(bootstrapData!.businesses).forEach(function (business) {
    const button = document.createElement('button'); button.textContent = business.nameTh;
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
  if (period.range === 'week') return 'เดือนอ้างอิง: ' + period.label + ' · ช่วงรวม: ' + period.from + ' – ' + period.to;
  return period.label;
}

function renderDashboard(data: Dashboard) {
  dashboardDataLoaded = true; setDashboardVisualState('ready');
  document.getElementById('period-label')!.textContent = dashboardPeriodLabel(data.period);
  document.getElementById('summary-income')!.textContent = formatMoney(data.summary.income);
  document.getElementById('summary-expense')!.textContent = formatMoney(data.summary.expense);
  const net = document.getElementById('summary-net'); net!.textContent = formatMoney(data.summary.net); net!.className = data.summary.net >= 0 ? 'income' : 'expense';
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
  appState.error = 'ไม่สามารถโหลดข้อมูลได้ กรุณาลองอีกครั้ง';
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
    ? 'ช่วงที่กำหนดเอง: ' + displayDate(customListRange.from) + ' – ' + displayDate(customListRange.to)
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
  setStatus('loading', 'กำลังโหลดข้อมูล...');
  const result = await apiRequest('getBootstrap');
  if (!result.ok) { showStartupError(result.error); return; }
  document.getElementById('dashboard')!.hidden = false;
  document.getElementById('add-transaction')!.hidden = false;
  bootstrapData = result.data; document.getElementById('user-name')!.textContent = result.data.user.displayName;
  if (typeof setLanguage === 'function') setLanguage(result.data.language);
  // The page started on the default timezone's today; start again on the owner's.
  appState.anchorDate = todayInAppTimezone(); syncListDatesToPeriod(); applyCurrencyToForm();
  renderNavigation(); renderTabs(); await loadDashboard();
}

function showStartupError(error: unknown) {
  document.getElementById('dashboard')!.hidden = true;
  document.getElementById('add-transaction')!.hidden = true;
  document.getElementById('bottom-nav')!.textContent = '';
  const status = document.getElementById('status');
  status!.hidden = false; status!.dataset.kind = 'error'; status!.textContent = error && (error as Error).message ? (error as Error).message : 'ไม่สามารถเริ่มแอปได้ กรุณาลองอีกครั้ง';
  const retry = document.createElement('button'); retry.type = 'button'; retry.textContent = 'ลองอีกครั้ง';
  retry.addEventListener('click', startApp); status!.appendChild(retry);
}

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', function () {
    syncListDatesToPeriod();
    document.getElementById('apply-filters')!.addEventListener('click', applyListFilters);
    document.getElementById('add-transaction')!.addEventListener('click', function(){showManualForm(null);});
    initializeFormFieldFocus_();document.getElementById('transaction-form')!.addEventListener('change',renderFormChoices);document.getElementById('form-date-today')!.addEventListener('click',function(){setFormFieldValue('form-date',todayInAppTimezone());});document.getElementById('form-date-yesterday')!.addEventListener('click',function(){setFormFieldValue('form-date',yesterdayOf(todayInAppTimezone()));});
    document.getElementById('form-business')!.addEventListener('change',refreshFormCategories);if(typeof moveReceiptToSelectedBusiness_==='function')document.getElementById('form-business')!.addEventListener('change',moveReceiptToSelectedBusiness_);document.getElementById('form-type')!.addEventListener('change',refreshFormCategories);
    ['form-type','form-payment','form-installment'].forEach(function(id){document.getElementById(id)!.addEventListener('change',refreshInstallmentFields);});document.getElementById('form-installment-months')!.addEventListener('input',function(event){(event.target! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value=(event.target! as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value.replace(/[^0-9]/g,'');});
    document.getElementById('transaction-form')!.addEventListener('submit',submitManualForm);document.getElementById('form-cancel')!.addEventListener('click',function(){formGeneration+=1;clearReceiptImage();showScreen('dashboard');});document.getElementById('form-delete')!.addEventListener('click',deleteFromForm);
    document.getElementById('saved-view-transaction')!.addEventListener('click',viewSavedTransaction);document.getElementById('saved-add-another')!.addEventListener('click',function(){showManualForm(null);});
    if(typeof initializeReceiptUi==='function')initializeReceiptUi();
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
