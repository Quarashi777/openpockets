function initializeSheets_(): void {
  const email = String(Session.getActiveUser().getEmail() || '').trim().toLowerCase();
  if (!email) throw new Error('Unable to identify active user');

  const spreadsheet = dataSpreadsheet_();
  const names = Object.keys(SHEET_SCHEMAS) as SheetName[];
  const coreNames = names.filter((name) => ['receipt_items', 'receipts', 'savings'].indexOf(name) < 0);
  const existing = names.filter((name) => spreadsheet.getSheetByName(name));
  if (existing.length === names.length) return;
  if (coreNames.every((name) => spreadsheet.getSheetByName(name))) {
    ensureSchema_();
    return;
  }
  if (existing.length > 0) throw new Error('Spreadsheet schema is incomplete');

  const createdAt = Utilities.formatDate(new Date(), appTimezone_(), "yyyy-MM-dd'T'HH:mm:ssXXX");
  const rowsBySheet: Record<SheetName, CellValue[][]> = {
    transactions: [],
    businesses: INITIAL_BUSINESSES.map((row) => row.concat(createdAt)),
    categories: INITIAL_CATEGORIES,
    users: [[email, email, 'owner', true, createdAt]],
    settings: INITIAL_SETTINGS,
    receipt_items: [],
    receipts: [],
    savings: []
  };

  names.forEach((name) => {
    const sheet = spreadsheet.insertSheet(name);
    const rows = ([SHEET_SCHEMAS[name]] as CellValue[][]).concat(rowsBySheet[name]);
    sheet.getRange(1, 1, rows.length, SHEET_SCHEMAS[name].length).setValues(rows);
    sheet.getRange(1, 1, 1, SHEET_SCHEMAS[name].length).setFontWeight('bold');
  });
}

function ensureSchema_(): void {
  const spreadsheet = dataSpreadsheet_();
  ['transactions', 'businesses', 'categories', 'users', 'settings'].forEach((name) => {
    if (!spreadsheet.getSheetByName(name)) throw new Error('Spreadsheet schema is incomplete');
  });

  (['transactions', 'receipt_items', 'receipts', 'savings'] as SheetName[]).forEach((name) => {
    let sheet = spreadsheet.getSheetByName(name);
    if (!sheet) {
      sheet = spreadsheet.insertSheet(name);
      sheet.getRange(1, 1, 1, SHEET_SCHEMAS[name].length).setValues([SHEET_SCHEMAS[name]]).setFontWeight('bold');
      return;
    }
    const lastColumn = Math.max(sheet.getLastColumn(), 1);
    const headers = sheet.getRange(1, 1, 1, lastColumn).getValues()[0].map(String);
    const missing = SHEET_SCHEMAS[name].filter((header) => headers.indexOf(header) === -1);
    if (missing.length) sheet.getRange(1, lastColumn + 1, 1, missing.length).setValues([missing]).setFontWeight('bold');
  });
  const settings = spreadsheet.getSheetByName('settings')!;
  const keys = settings.getRange(1, 1, Math.max(settings.getLastRow(), 1), 1).getValues().flat().map(String);
  if (keys.indexOf('anthropic_effort') < 0 && keys.indexOf('ai_provider') < 0) settings.getRange(settings.getLastRow() + 1, 1, 1, 2).setValues([['anthropic_effort', 'low']]);
  if (keys.indexOf('ai_provider') < 0) {
    // Copy the legacy Anthropic settings; the anthropic_* rows stay so the change can be rolled back.
    const legacy = aiSettingsFromRows_(settings.getRange(1, 1, settings.getLastRow(), 2).getValues().reduce((result: SettingsMap, row) => { result[String(row[0])] = row[1]; return result; }, {}));
    settings.getRange(settings.getLastRow() + 1, 1, 4, 2).setValues([['ai_provider', 'anthropic'], ['ai_model', legacy.model], ['ai_effort', legacy.effort], ['ai_thinking', legacy.thinking]]);
  }
}

// Run from the editor after a schema change: names ending in _ are not listed in the editor's run menu.
// Being public it is also callable from google.script.run, so it is limited to the owner like findDuplicateReceiptItems.
function runEnsureSchema(): ApiResponse<Record<string, never>> {
  return apiCall_(function () {
    requireOwner_();
    withMasterLock_(ensureSchema_);
    return {};
  });
}

// The default first sheet of a new data spreadsheet is renamed to this and removed once the app's sheets exist.
const PLACEHOLDER_SHEET_NAME_ = '__openpockets_placeholder__';

// The receipts folder createOwnDataSpreadsheet_ made in this execution ('' when none).
let receiptsFolderMadeNow_ = '';

// Makes Finance, Finance/receipts and "OpenPockets data" in the runner's My Drive and remembers the spreadsheet in their
// DATA_SPREADSHEET_ID user property at once, so a run stopped part way comes back to it (findDataSpreadsheet_).
function createOwnDataSpreadsheet_(): GoogleAppsScript.Spreadsheet.Spreadsheet {
  const data = SpreadsheetApp.create(DATA_SPREADSHEET_NAME_);
  const first = data.getSheets()[0];
  if (first) first.setName(PLACEHOLDER_SHEET_NAME_);
  PropertiesService.getUserProperties().setProperty('DATA_SPREADSHEET_ID', data.getId());
  const finance = DriveApp.getRootFolder().createFolder('Finance');
  receiptsFolderMadeNow_ = finance.createFolder('receipts').getId();
  DriveApp.getFileById(data.getId()).moveTo(finance);
  return data;
}

// drive_root_folder_id: the receipts folder next to the data spreadsheet (Finance/receipts), made if a run stopped before it.
// Only for a spreadsheet the runner made with createOwnDataSpreadsheet_; an existing install keeps its setting.
function ensureReceiptsFolderSetting_(data: GoogleAppsScript.Spreadsheet.Spreadsheet): void {
  if (String((readAll_('settings').find((item) => item.key === 'drive_root_folder_id') || {} as Partial<SettingRow>).value || '').trim()) return;
  const file = DriveApp.getFileById(data.getId());
  const parents = file.getParents();
  const root = DriveApp.getRootFolder();
  let finance = parents.hasNext() ? parents.next() : root;
  // Stopped before the move into Finance: make Finance now and move the spreadsheet in.
  if (finance.getId() === root.getId()) { finance = root.createFolder('Finance'); file.moveTo(finance); }
  const receipts = finance.getFoldersByName('receipts');
  upsertSetting_('drive_root_folder_id', (receipts.hasNext() ? receipts.next() : finance.createFolder('receipts')).getId());
}

function removePlaceholderSheet_(spreadsheet: GoogleAppsScript.Spreadsheet.Spreadsheet): void {
  const placeholder = spreadsheet.getSheetByName(PLACEHOLDER_SHEET_NAME_);
  if (placeholder && spreadsheet.getSheets().length > 1) spreadsheet.deleteSheet(placeholder);
}

// Whether the signed-in user is the Drive owner of the spreadsheet. A bound install's own spreadsheet counts as theirs
// (an install from before the split keeps working as it did).
function ownsInDrive_(spreadsheet: GoogleAppsScript.Spreadsheet.Spreadsheet): boolean {
  const bound = boundSpreadsheet_();
  if (bound && bound.getId() === spreadsheet.getId()) return true;
  try {
    const owner = DriveApp.getFileById(spreadsheet.getId()).getOwner();
    return !!owner && String(owner.getEmail() || '').trim().toLowerCase() === signedInEmail_();
  } catch (error) { return false; }
}

// The setup both entry points share, under the master lock. The runner's data comes from findDataSpreadsheet_ (their own
// only), else a new one is made. A first run (no users yet) makes the runner the owner, protects the master sheets and
// writes the language and the currency chosen. Running it again changes nothing. Returns true when this run made the
// first owner (new data, or data left without users by a run stopped part way).
function prepareOwnData_(choices: { currency?: string; language?: string }, existingUsers: (users: UserRow[]) => boolean): boolean {
  const existing = findDataSpreadsheet_();
  const data = existing || createOwnDataSpreadsheet_();
  const made = !existing || !hasAppSheets_(data) || data.getSheetByName(PLACEHOLDER_SHEET_NAME_) !== null;
  dataSpreadsheetCache_ = data;
  const users = data.getSheetByName('users') ? readAll_('users') : [];
  // Data without users becomes the runner's only if the runner owns it in Drive: an id that points at someone else's
  // unfinished data (M6 stores ids of shared data) must not make the runner its owner.
  if (!users.length && existing && !ownsInDrive_(data)) throw appError_('UNAUTHORIZED', 'ไม่มีสิทธิ์เข้าใช้งาน');
  // With users already there the callback checks the runner and says whether to go on (setup brings the sheets up to date).
  if (users.length && !existingUsers(users)) return false;
  initializeSheets_();
  removePlaceholderSheet_(data);
  if (made && !users.length) {
    if (receiptsFolderMadeNow_) upsertSetting_('drive_root_folder_id', receiptsFolderMadeNow_);
    else ensureReceiptsFolderSetting_(data);
  }
  if (!users.length && !readAll_('users').length) {
    const email = signedInEmail_();
    if (!email) throw new Error('Unable to identify active user');
    appendRow_('users', { email: email, displayName: email, role: 'owner', active: true, createdAt: Utilities.formatDate(new Date(), appTimezone_(), "yyyy-MM-dd'T'HH:mm:ssXXX") });
  }
  if (users.length) return false;
  // A new install (no users before this run): only the first owner may edit the master sheets (Issue #17).
  // Existing users run protectMasterSheets by hand once, so a second run here changes no protection.
  applyMasterSheetProtection_('setupOpenPockets protectMasterSheets');
  // A new install starts in the chosen language, English by default (docs/23 23.13). An install without the language row
  // reads as Thai, as before.
  if (!readAll_('settings').some((row) => row.key === 'language')) saveAppLanguage_(choices.language || 'en');
  if (choices.currency) upsertSetting_('currency', choices.currency);
  return true;
}

// First setup, run from the editor (names ending in _ are not listed in its run menu) for an install of your own. Same
// as Start (startOpenPockets) without the choices. Being public it is also callable from google.script.run, so once an
// users sheet has rows only an active owner may run it; an empty users sheet takes the runner as the first owner.
function setupOpenPockets(): ApiResponse<Record<string, never>> {
  const result = apiCall_(function () {
    withMasterLock_(function () { prepareOwnData_({}, function (users) { requireOwner_(users); return true; }); });
    return {};
  });
  // The editor shows this in its execution log.
  console.log(JSON.stringify(result));
  return result;
}

// The welcome screen's Start (docs/design/hosted-app.md 5): makes the signed-in user's own data with the currency and
// the language chosen, or does nothing when they already have data (a second press, another tab). The lock and the
// check inside it keep two presses from making two. Nobody's data but the runner's own is ever made or connected.
function startOpenPockets(payload: StartPayload): ApiResponse<{ created: boolean }> {
  return apiCall_(function () {
    const currency = String(payload && payload.currency || '');
    const language = String(payload && payload.language || '');
    if (!Object.prototype.hasOwnProperty.call(GENERAL_CURRENCIES, currency) || APP_LANGUAGES.indexOf(language) < 0) throw appError_('VALIDATION_ERROR', 'ค่าที่เลือกไม่ถูกต้อง');
    // Start makes or finishes only the runner's own data, so the runner's own lock is enough to keep two presses (two tabs)
    // from making two; other users' Start does not wait for it (the master lock is shared by everyone).
    const created = withUserLock_(function () {
      return prepareOwnData_({ currency: currency, language: language }, function (users) { requireUser_(users); return false; });
    });
    return { created: created };
  });
}

// A household for the screens: who owns it and when it was made, never anything read from inside it but the users check.
function householdSummaries_(): HouseholdSummary[] {
  const current = String(PropertiesService.getUserProperties().getProperty('DATA_SPREADSHEET_ID') || '').trim();
  return householdCandidates_().map((item) => ({ id: item.id, ownerEmail: item.ownerEmail, createdAt: item.createdAt, mine: item.mine, current: item.id === current }));
}

// What the welcome screen shows: the currencies, the signed-in email (to give to a household's owner) and the households
// shared with this user that list them. Joining one is always the user's own choice (joinHousehold): one that someone
// shares and lists the user in could be a trap, so none is connected on its own (docs/design/hosted-app.md 4).
function getWelcome(): ApiResponse<WelcomeData> {
  return apiCall_(function () {
    return { currencies: generalCurrencyOptions_(), email: signedInEmail_(), households: householdSummaries_().filter((item) => !item.mine) };
  });
}

// Connects the signed-in user to a household they chose on the welcome screen or in My account. Only a candidate
// (an "OpenPockets data" in their Drive that lists them as an active user) can be chosen; any other id is refused.
function joinHousehold(payload: IdPayload): ApiResponse<{ id: string }> {
  return apiCall_(function () {
    const id = String(payload && payload.id || '').trim();
    const chosen = id ? householdCandidates_().filter((item) => item.id === id)[0] : null;
    if (!chosen) throw appError_('NOT_FOUND', 'ไม่พบข้อมูลนี้');
    PropertiesService.getUserProperties().setProperty('DATA_SPREADSHEET_ID', chosen.id);
    dataSpreadsheetCache_ = chosen.spreadsheet;
    return { id: chosen.id };
  });
}

// My account (every user): the households to switch to, and the user's own key for the AI the owner chose. The key
// itself never leaves the server; only whether there is one and its last four characters.
function getMyAccount(): ApiResponse<MyAccount> {
  return apiCall_(function () {
    requireUser_();
    const settings = readAll_('settings').reduce((result: SettingsMap, item) => { result[item.key] = item.value; return result; }, {});
    const provider = aiSettingsFromRows_(settings).provider;
    const summary = aiProviderSummaries_().filter((item) => item.id === provider)[0];
    return { email: signedInEmail_(), households: householdSummaries_(), ai: summary ? { provider: summary.id, label: summary.label, registered: summary.registered, last4: summary.last4 } : null };
  });
}

// A user's own key for the AI the owner chose (members cannot choose it). A key that plainly belongs to another provider is refused.
function registerMyAiKey(payload: { key: string }): ApiResponse<AiKeyRegistration> {
  return apiCall_(function () {
    requireUser_();
    const config = aiSettingsFromRows_(readAll_('settings').reduce((result: SettingsMap, item) => { result[item.key] = item.value; return result; }, {}));
    const key = String(payload && payload.key || '').trim();
    const detected = config.provider === 'custom' ? '' : aiDetectProvider_(key);
    if (detected && detected !== config.provider) throw appError_('AI_KEY_OTHER_PROVIDER', 'API key นี้เป็นของผู้ให้บริการอื่น กรุณาใช้ API key ของผู้ให้บริการที่เจ้าของเลือก');
    return aiRegisterKey_({ key: key, provider: config.provider, baseUrl: config.provider === 'custom' ? config.baseUrl : '' });
  });
}

// A member taken off this household (inactive or no longer listed) keeps the stored id until here: forget it, so the
// next screen is the welcome screen with the households they are still in. Only an id that opened and whose users sheet
// has rows is forgotten; nothing is forgotten on a passing error.
function forgetRemovedHousehold_(): boolean {
  try { return forgetRemovedHouseholdNow_(); } catch (error) { return false; }
}

function forgetRemovedHouseholdNow_(): boolean {
  const properties = PropertiesService.getUserProperties();
  const id = String(properties.getProperty('DATA_SPREADSHEET_ID') || '').trim();
  if (!id || !dataSpreadsheetCache_ || dataSpreadsheetCache_.getId() !== id) return false;
  if (!dataSpreadsheetCache_.getSheetByName('users') || dataSpreadsheetCache_.getSheetByName('users')!.getLastRow() < 2) return false;
  if (isActiveUserOf_(dataSpreadsheetCache_, signedInEmail_(), '')) return false;
  properties.deleteProperty('DATA_SPREADSHEET_ID');
  dataSpreadsheetCache_ = null;
  return true;
}

function getBootstrap(params?: BootstrapParams): ApiResponse<Bootstrap> {
  return apiCall_(function () {
    try { return bootstrapOf_(params); } catch (error) {
      if (error && (error as AppError).code === 'UNAUTHORIZED' && forgetRemovedHousehold_()) throw appError_('SETUP_REQUIRED', 'ยังไม่ได้ตั้งค่าระบบ กรุณาให้เจ้าของรัน setupOpenPockets ในตัวแก้ไข Apps Script ก่อน');
      throw error;
    }
  });
}

function bootstrapOf_(params?: BootstrapParams): Bootstrap {
  {
    const wanted = params && params.dashboard;
    if (wanted) {
      // The first home data comes from the same batchGet, saving the client a second call (about 1.5-2 s) before the numbers show.
      try {
        const context = readDashboardBatch_(dashboardSheetNames_(), requireUser_);
        const bootstrap = bootstrapFromContext_(context);
        const dashboardParams = { businessId: String(wanted.businessId), range: wanted.range, anchorDate: String(wanted.anchorDate) };
        bootstrap.dashboard = { params: dashboardParams, data: dashboardFromContext_(context, dashboardParams) };
        return bootstrap;
      } catch (error) {
        const code = error && (error as AppError).code;
        if (code === 'UNAUTHORIZED' || code === 'SETUP_REQUIRED') throw error;
        // Any other failure belongs to the home data: start as before, and the client's getDashboard shows its error.
      }
    }
    // One batchGet for the four sheets: reading them one by one took about 3 s before the first screen.
    return bootstrapFromContext_(readDashboardBatch_(['users', 'businesses', 'categories', 'settings'], requireUser_));
  }
}

function bootstrapFromContext_(context: DashboardContext): Bootstrap {
    const user = context.user!;
    const businesses = context.businesses
      .filter((business) => isTrue_(business.active))
      .sort((left, right) => Number(left.sortOrder) - Number(right.sortOrder))
      .map((business) => ({ id: business.id, nameTh: business.nameTh, nameEn: business.nameEn, sortOrder: business.sortOrder }));
    const categories = context.categories
      .filter((category) => isTrue_(category.active))
      .map((category) => ({ id: category.id, businessId: category.businessId, type: category.type,
        nameTh: category.nameTh, nameEn: category.nameEn, keywords: category.keywords, sortOrder: category.sortOrder }));
    const settingRows = context.settings!;
    const settings = settingRows.reduce((result: Record<string, CellValue>, setting) => {
      result[snakeToCamel_(setting.key)] = setting.value;
      return result;
    }, {});
    const settingValues = settingRows.reduce((result: SettingsMap, setting) => { result[setting.key] = setting.value; return result; }, {});
    const general = generalSettingsFrom_(settingValues);
    return { user: user, businesses: businesses, businessOrder: context.businesses.map((business) => business.id), categories: categories, settings: settings, general: general, language: appLanguageFrom_(settingValues) };
}

function businessIdFromName_(name: unknown): string {
  return String(name || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}

function createBusiness(payload: CreateBusinessPayload): ApiResponse<{ id: string }> {
  return apiCall_(function () {
    requireOwner_(); payload = payload || {} as CreateBusinessPayload;
    const nameTh = String(payload.nameTh || '').trim(); const nameEn = String(payload.nameEn || '').trim(); const baseId = businessIdFromName_(nameEn);
    if (!nameTh || !nameEn || !baseId) throw appError_('VALIDATION_ERROR', 'ข้อมูลบัญชีไม่ถูกต้อง');
    const lock = LockService.getScriptLock(); lock.waitLock(30000); let folder: GoogleAppsScript.Drive.Folder | null = null;
    try {
      const businesses = readAll_('businesses'); let id = baseId; let suffix = 2;
      while (businesses.some((item) => item.id === id)) id = baseId + '_' + suffix++;
      const rootId = (readAll_('settings').find((item) => item.key === 'drive_root_folder_id') || {} as Partial<SettingRow>).value;
      if (!rootId) throw appError_('CONFIG_ERROR', 'ยังไม่ได้ตั้งค่าโฟลเดอร์ใบเสร็จ');
      folder = DriveApp.getFolderById(rootId as string).createFolder(id);
      appendRow_('businesses', { id:id,nameTh:nameTh,nameEn:nameEn,active:true,sortOrder:businesses.reduce((max,item)=>Math.max(max,Number(item.sortOrder)||0),0)+1,driveFolderId:folder.getId(),createdAt:Utilities.formatDate(new Date(),appTimezone_(),"yyyy-MM-dd'T'HH:mm:ssXXX") });
      return { id:id };
    } catch (error) { if (folder) folder.setTrashed(true); throw error; }
    finally { lock.releaseLock(); }
  });
}

function withUserLock_<T>(operation: () => T): T {
  const lock = LockService.getUserLock();
  lock.waitLock(30000);
  try { return operation(); } finally { lock.releaseLock(); }
}

function withMasterLock_<T>(operation: () => T): T {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try { return operation(); } finally { lock.releaseLock(); }
}

function archiveBusiness(payload: IdPayload): ApiResponse<{ id: string }> {
  return apiCall_(function () { return withMasterLock_(function () { requireOwner_(); const business=payload&&findById_('businesses',payload.id);if(!business)throw appError_('NOT_FOUND','ไม่พบบัญชีนี้');updateRow_('businesses',business.id,{active:false});return{id:business.id}; }); });
}

function getAdminData(): ApiResponse<AdminData> {
  return apiCall_(function(){
    // One batchGet like getBootstrap, checked for an owner on the users range it read: reading the sheets one by one took about 4 s.
    const context=readDashboardBatch_((['users','businesses','categories','settings'] as SheetName[]).concat(savingsSheetExists_()?['savings']:[]),requireOwner_);
    const settings=context.settings!.reduce((result: SettingsMap,item)=>{result[item.key]=item.value;return result;},{});const opening=openingCashByBusiness_(context.savings||[]);return{businesses:context.businesses.map((item)=>({id:item.id,nameTh:item.nameTh,nameEn:item.nameEn,active:isTrue_(item.active),sortOrder:Number(item.sortOrder)||0,openingCashSatang:opening[item.id]||0})),categories:context.categories,users:context.users,aiProviders:aiProviderSummaries_(),generalSettings:generalSettingsFrom_(settings),currencyOptions:generalCurrencyOptions_(),currencyLocked:hasTransactions_(),aiSettings:(function(config){return{provider:config.provider,model:config.model,effort:config.effort,baseUrl:config.baseUrl};})(aiSettingsFromRows_(settings))};});
}

function listAiModels(payload: ListAiModelsPayload): ApiResponse<{ models: AiModel[] }> {
  return apiCall_(function(){requireOwner_();return{models:aiListModels_(aiProvider_(String(payload&&payload.provider||'')).id,!!(payload&&payload.refresh),'',aiStoredBaseUrl_())};});
}

function registerAiKey(payload: RegisterAiKeyPayload): ApiResponse<AiKeyRegistration> {
  return apiCall_(function(){requireOwner_();return withMasterLock_(function () { requireOwner_();const result=aiRegisterKey_(payload);if(result.id==='custom')aiStoreBaseUrl_(result.baseUrl);return result;});});
}

function aiStoredBaseUrl_(): string { const row = readAll_('settings').find((item) => item.key === 'ai_custom_base_url'); return row ? String(row.value || '').trim() : ''; }

// Spreadsheets created before the custom provider have no ai_custom_base_url row yet.
function aiStoreBaseUrl_(baseUrl: string): void {
  if (readAll_('settings').some((item) => item.key === 'ai_custom_base_url')) updateRow_('settings', 'ai_custom_base_url', { value: baseUrl });
  else appendRow_('settings', { key: 'ai_custom_base_url', value: baseUrl });
}

// Settings sheets created before a key existed have no row for it yet.
// Any row counts, deleted ones included: their amounts are in the current currency too.
function hasTransactions_(): boolean {
  const sheet = dataSpreadsheet_().getSheetByName('transactions');
  return !!sheet && sheet.getLastRow() > 1;
}

function upsertSetting_(key: string, value: CellValue): void {
  if (readAll_('settings').some((item) => item.key === key)) updateRow_('settings', key, { value: value });
  else appendRow_('settings', { key: key, value: value });
}

function updateGeneralSettings(payload: GeneralSettingsPayload): ApiResponse<GeneralSettings> {
  return apiCall_(function () {
    requireOwner_();
    const weekStart = String(payload && payload.weekStart || '');
    const timezone = String(payload && payload.timezone || '');
    const currency = String(payload && payload.currency || '');
    const language = payload && payload.language !== undefined ? String(payload.language) : '';
    if (GENERAL_WEEK_STARTS.indexOf(weekStart) < 0 || !isUsableTimezone_(timezone) || !Object.prototype.hasOwnProperty.call(GENERAL_CURRENCIES, currency) || (payload && payload.language !== undefined && APP_LANGUAGES.indexOf(language) < 0)) throw appError_('VALIDATION_ERROR', 'ค่าที่เลือกไม่ถูกต้อง');
    return withMasterLock_(function () {
      requireOwner_();
      // Stored amounts carry no currency, so changing it would relabel them; it is fixed once any transaction exists.
      if (currency !== appGeneralSettings_().currency && hasTransactions_()) throw appError_('CURRENCY_LOCKED', 'มีรายการแล้ว ไม่สามารถเปลี่ยนสกุลเงินได้');
      upsertSetting_('week_start', weekStart);
      upsertSetting_('timezone', timezone);
      upsertSetting_('currency', currency);
      if (language) saveAppLanguage_(language);
      return generalSettingsFrom_({ week_start: weekStart, timezone: timezone, currency: currency });
    });
  });
}

function updateAiSettings(payload: ReceiptModelTarget): ApiResponse<AiConnectionTest> {
  return apiCall_(function(){requireOwner_();const config=aiValidatedConfig_(payload,aiStoredBaseUrl_());const tested=aiConnectionTest_(config);return withMasterLock_(function () { requireOwner_();ensureSchema_();updateRow_('settings','ai_provider',{value:config.provider});updateRow_('settings','ai_model',{value:config.model});updateRow_('settings','ai_effort',{value:config.effort});updateRow_('settings','ai_thinking',{value:config.thinking});return tested;});});
}

function createCategory(payload: CreateCategoryPayload): ApiResponse<{ id: string }> {
  return apiCall_(function(){requireOwner_();payload=payload||{} as CreateCategoryPayload;const business=findById_('businesses',payload.businessId);const nameTh=String(payload.nameTh||'').trim();const nameEn=String(payload.nameEn||'').trim();const slug=businessIdFromName_(nameEn);if(!business||!isTrue_(business.active)||['income','expense'].indexOf(payload.type)<0||!nameTh||!slug)throw appError_('VALIDATION_ERROR','ข้อมูลหมวดหมู่ไม่ถูกต้อง');const lock=LockService.getScriptLock();lock.waitLock(30000);try{const rows=readAll_('categories');const base=payload.businessId+'_'+slug;let id=base,suffix=2;while(rows.some((item)=>item.id===id))id=base+'_'+suffix++;const same=rows.filter((item)=>item.businessId===payload.businessId&&item.type===payload.type);appendRow_('categories',{id:id,businessId:payload.businessId,type:payload.type,nameTh:nameTh,nameEn:nameEn,keywords:String(payload.keywords||'').trim(),sortOrder:same.reduce((max,item)=>Math.max(max,Number(item.sortOrder)||0),0)+1,active:true});return{id:id};}finally{lock.releaseLock();}});
}

function updateCategory(payload: UpdateCategoryPayload): ApiResponse<{ id: string }> {
  return apiCall_(function () { return withMasterLock_(function () {requireOwner_();payload=payload||{} as UpdateCategoryPayload;const category=findById_('categories',payload.id);const patch=payload.patch||{};const allowed=['nameTh','nameEn','keywords','sortOrder'];if(!category||Object.keys(patch).length===0||Object.keys(patch).some((key)=>allowed.indexOf(key)<0))throw appError_('VALIDATION_ERROR','ข้อมูลหมวดหมู่ไม่ถูกต้อง');const changes: Record<string, string | number>={};Object.keys(patch).forEach((key)=>{changes[key]=key==='sortOrder'?Number((patch as Record<string, unknown>)[key]):String((patch as Record<string, unknown>)[key]||'').trim();});if((Object.prototype.hasOwnProperty.call(changes,'nameTh')&&!changes.nameTh)||(Object.prototype.hasOwnProperty.call(changes,'sortOrder')&&(!Number.isInteger(changes.sortOrder)||(changes.sortOrder as number)<1)))throw appError_('VALIDATION_ERROR','ข้อมูลหมวดหมู่ไม่ถูกต้อง');updateRow_('categories',category.id,changes as RowPatch<CategoryRow>);return{id:category.id};}); });
}

function archiveCategory(payload: IdPayload): ApiResponse<{ id: string }> {
  return apiCall_(function () { return withMasterLock_(function () {requireOwner_();const category=payload&&findById_('categories',payload.id);if(!category)throw appError_('NOT_FOUND','ไม่พบหมวดหมู่นี้');updateRow_('categories',category.id,{active:false});return{id:category.id};}); });
}

function normalizeEmail_(value: unknown): string { return String(value || '').trim().toLowerCase(); }

// A user added in Users gets edit access to the household's data spreadsheet and its receipts folder, so the same app
// link opens it for them (docs/design/hosted-app.md 4). Only those two are shared, not the folder around them: an
// install's data may sit in a folder (or My Drive) that holds other files. A bound install (its spreadsheet holds the
// code too) is shared by hand as before. false when it was not shared; the user row stays either way.
function shareHouseholdWith_(email: string): boolean {
  try {
    const data = dataSpreadsheet_();
    const bound = boundSpreadsheet_();
    if (bound && bound.getId() === data.getId()) return false;
    DriveApp.getFileById(data.getId()).addEditor(email);
    const folderRow = readAll_('settings').filter((item) => item.key === 'drive_root_folder_id')[0];
    const folderId = folderRow ? String(folderRow.value || '').trim() : '';
    if (folderId) DriveApp.getFolderById(folderId).addEditor(email);
    return true;
  } catch (error) {
    console.error(logSafe_('shareHouseholdWith_ failed: ' + String(error && (error as Error).message || error)));
    return false;
  }
}

// The link to send to a new user: this web app's own URL ('' outside a web app, as in the editor).
function appUrl_(): string {
  try { return ScriptApp.getService().getUrl() || ''; } catch (error) { return ''; }
}

// Owners changed in Users: only the active owners may edit the master sheets (Issue #17), so the protection follows.
// A failure leaves the user change in place and is logged; protectMasterSheets can be run by hand.
function reprotectMasterSheets_(): void {
  try { applyMasterSheetProtection_('users reprotectMasterSheets'); } catch (error) { console.error(logSafe_('reprotectMasterSheets_ failed: ' + String(error && (error as Error).message || error))); }
}

function createUser(payload: CreateUserPayload): ApiResponse<UserSaved> {
  return apiCall_(function(){requireOwner_();payload=payload||{} as CreateUserPayload;const email=normalizeEmail_(payload.email);const displayName=String(payload.displayName||'').trim();if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||!displayName||['owner','member'].indexOf(payload.role)<0)throw appError_('VALIDATION_ERROR','ข้อมูลผู้ใช้ไม่ถูกต้อง');const lock=LockService.getScriptLock();lock.waitLock(30000);try{if(readAll_('users').some((item)=>normalizeEmail_(item.email)===email))throw appError_('CONFLICT','ผู้ใช้นี้มีอยู่แล้ว');appendRow_('users',{email:email,displayName:displayName,role:payload.role,active:true,createdAt:Utilities.formatDate(new Date(),appTimezone_(),"yyyy-MM-dd'T'HH:mm:ssXXX")});const shared=shareHouseholdWith_(email);if(payload.role==='owner')reprotectMasterSheets_();return{email:email,shared:shared,appUrl:appUrl_()};}finally{lock.releaseLock();}});
}

function updateUser(payload: UpdateUserPayload): ApiResponse<UserSaved> {
  return apiCall_(function(){requireOwner_();payload=payload||{} as UpdateUserPayload;const email=normalizeEmail_(payload.email);const patch=payload.patch||{};const keys=Object.keys(patch);if(!email||keys.length===0||keys.some((key)=>['role','active'].indexOf(key)<0)||(Object.prototype.hasOwnProperty.call(patch,'role')&&['owner','member'].indexOf(patch.role!)<0)||(Object.prototype.hasOwnProperty.call(patch,'active')&&typeof patch.active!=='boolean'))throw appError_('VALIDATION_ERROR','ข้อมูลผู้ใช้ไม่ถูกต้อง');const lock=LockService.getScriptLock();lock.waitLock(30000);try{const user=findById_('users',email);if(!user)throw appError_('NOT_FOUND','ไม่พบผู้ใช้นี้');const remainsOwner=(patch.role===undefined?user.role:patch.role)==='owner'&&(patch.active===undefined?isTrue_(user.active):patch.active);if(user.role==='owner'&&isTrue_(user.active)&&!remainsOwner){const activeOwners=readAll_('users').filter((item)=>item.role==='owner'&&isTrue_(item.active));if(activeOwners.length<=1)throw appError_('LAST_OWNER','ต้องมีเจ้าของที่ใช้งานอย่างน้อยหนึ่งคน');}updateRow_('users',email,patch);if(user.role==='owner'||patch.role==='owner')reprotectMasterSheets_();return{email:email,unshareHint:patch.active===false};}finally{lock.releaseLock();}});
}
