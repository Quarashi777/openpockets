function initializeSheets_() {
  const email = String(Session.getActiveUser().getEmail() || '').trim().toLowerCase();
  if (!email) throw new Error('Unable to identify active user');

  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  const names = Object.keys(SHEET_SCHEMAS);
  const coreNames = names.filter((name) => ['receipt_items', 'receipts'].indexOf(name) < 0);
  const existing = names.filter((name) => spreadsheet.getSheetByName(name));
  if (existing.length === names.length) return;
  if (coreNames.every((name) => spreadsheet.getSheetByName(name))) {
    ensureSchema_();
    return;
  }
  if (existing.length > 0) throw new Error('Spreadsheet schema is incomplete');

  const createdAt = Utilities.formatDate(new Date(), appTimezone_(), "yyyy-MM-dd'T'HH:mm:ssXXX");
  const rowsBySheet = {
    transactions: [],
    businesses: INITIAL_BUSINESSES.map((row) => row.concat(createdAt)),
    categories: INITIAL_CATEGORIES,
    users: [[email, email, 'owner', true, createdAt]],
    settings: INITIAL_SETTINGS,
    receipt_items: [],
    receipts: []
  };

  names.forEach((name) => {
    const sheet = spreadsheet.insertSheet(name);
    const rows = [SHEET_SCHEMAS[name]].concat(rowsBySheet[name]);
    sheet.getRange(1, 1, rows.length, SHEET_SCHEMAS[name].length).setValues(rows);
    sheet.getRange(1, 1, 1, SHEET_SCHEMAS[name].length).setFontWeight('bold');
  });
}

function ensureSchema_() {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  ['transactions', 'businesses', 'categories', 'users', 'settings'].forEach((name) => {
    if (!spreadsheet.getSheetByName(name)) throw new Error('Spreadsheet schema is incomplete');
  });

  ['transactions', 'receipt_items', 'receipts'].forEach((name) => {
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
  const settings = spreadsheet.getSheetByName('settings');
  const keys = settings.getRange(1, 1, Math.max(settings.getLastRow(), 1), 1).getValues().flat().map(String);
  if (keys.indexOf('anthropic_effort') < 0 && keys.indexOf('ai_provider') < 0) settings.getRange(settings.getLastRow() + 1, 1, 1, 2).setValues([['anthropic_effort', 'low']]);
  if (keys.indexOf('ai_provider') < 0) {
    // Copy the legacy Anthropic settings; the anthropic_* rows stay so the change can be rolled back.
    const legacy = aiSettingsFromRows_(settings.getRange(1, 1, settings.getLastRow(), 2).getValues().reduce((result, row) => { result[String(row[0])] = row[1]; return result; }, {}));
    settings.getRange(settings.getLastRow() + 1, 1, 4, 2).setValues([['ai_provider', 'anthropic'], ['ai_model', legacy.model], ['ai_effort', legacy.effort], ['ai_thinking', legacy.thinking]]);
  }
}

// Run from the editor after a schema change: names ending in _ are not listed in the editor's run menu.
// Being public it is also callable from google.script.run, so it is limited to the owner like findDuplicateReceiptItems.
function runEnsureSchema() {
  return apiCall_(function () {
    requireOwner_();
    withMasterLock_(ensureSchema_);
    return {};
  });
}

function getBootstrap() {
  return apiCall_(function () {
    const user = requireUser_();
    const allBusinesses = readAll_('businesses');
    const businesses = allBusinesses
      .filter((business) => isTrue_(business.active))
      .sort((left, right) => Number(left.sortOrder) - Number(right.sortOrder))
      .map((business) => ({ id: business.id, nameTh: business.nameTh, nameEn: business.nameEn, sortOrder: business.sortOrder }));
    const categories = readAll_('categories')
      .filter((category) => isTrue_(category.active))
      .map((category) => ({ id: category.id, businessId: category.businessId, type: category.type,
        nameTh: category.nameTh, nameEn: category.nameEn, keywords: category.keywords, sortOrder: category.sortOrder }));
    const settingRows = readAll_('settings');
    const settings = settingRows.reduce((result, setting) => {
      result[snakeToCamel_(setting.key)] = setting.value;
      return result;
    }, {});
    const settingValues = settingRows.reduce((result, setting) => { result[setting.key] = setting.value; return result; }, {});
    const general = generalSettingsFrom_(settingValues);
    return { user: user, businesses: businesses, businessOrder: allBusinesses.map((business) => business.id), categories: categories, settings: settings, general: general, language: appLanguageFrom_(settingValues) };
  });
}

function businessIdFromName_(name) {
  return String(name || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}

function createBusiness(payload) {
  return apiCall_(function () {
    requireOwner_(); payload = payload || {};
    const nameTh = String(payload.nameTh || '').trim(); const nameEn = String(payload.nameEn || '').trim(); const baseId = businessIdFromName_(nameEn);
    if (!nameTh || !nameEn || !baseId) throw appError_('VALIDATION_ERROR', 'ข้อมูลบัญชีไม่ถูกต้อง');
    const lock = LockService.getScriptLock(); lock.waitLock(30000); let folder = null;
    try {
      const businesses = readAll_('businesses'); let id = baseId; let suffix = 2;
      while (businesses.some((item) => item.id === id)) id = baseId + '_' + suffix++;
      const rootId = (readAll_('settings').find((item) => item.key === 'drive_root_folder_id') || {}).value;
      if (!rootId) throw appError_('CONFIG_ERROR', 'ยังไม่ได้ตั้งค่าโฟลเดอร์ใบเสร็จ');
      folder = DriveApp.getFolderById(rootId).createFolder(id);
      appendRow_('businesses', { id:id,nameTh:nameTh,nameEn:nameEn,active:true,sortOrder:businesses.reduce((max,item)=>Math.max(max,Number(item.sortOrder)||0),0)+1,driveFolderId:folder.getId(),createdAt:Utilities.formatDate(new Date(),appTimezone_(),"yyyy-MM-dd'T'HH:mm:ssXXX") });
      return { id:id };
    } catch (error) { if (folder) folder.setTrashed(true); throw error; }
    finally { lock.releaseLock(); }
  });
}

function withMasterLock_(operation) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try { return operation(); } finally { lock.releaseLock(); }
}

function archiveBusiness(payload) {
  return apiCall_(function () { return withMasterLock_(function () { requireOwner_(); const business=payload&&findById_('businesses',payload.id);if(!business)throw appError_('NOT_FOUND','ไม่พบบัญชีนี้');updateRow_('businesses',business.id,{active:false});return{id:business.id}; }); });
}

function getAdminData() {
  return apiCall_(function(){requireOwner_();const settings=readAll_('settings').reduce((result,item)=>{result[item.key]=item.value;return result;},{});return{businesses:readAll_('businesses').map((item)=>({id:item.id,nameTh:item.nameTh,nameEn:item.nameEn,active:isTrue_(item.active),sortOrder:Number(item.sortOrder)||0})),categories:readAll_('categories'),users:readAll_('users'),aiProviders:aiProviderSummaries_(),generalSettings:generalSettingsFrom_(settings),currencyOptions:generalCurrencyOptions_(),currencyLocked:hasTransactions_(),aiSettings:(function(config){return{provider:config.provider,model:config.model,effort:config.effort,baseUrl:config.baseUrl};})(aiSettingsFromRows_(settings))};});
}

function listAiModels(payload) {
  return apiCall_(function(){requireOwner_();return{models:aiListModels_(aiProvider_(String(payload&&payload.provider||'')).id,!!(payload&&payload.refresh),'',aiStoredBaseUrl_())};});
}

function registerAiKey(payload) {
  return apiCall_(function(){requireOwner_();return withMasterLock_(function () { requireOwner_();const result=aiRegisterKey_(payload);if(result.id==='custom')aiStoreBaseUrl_(result.baseUrl);return result;});});
}

function aiStoredBaseUrl_() { const row = readAll_('settings').find((item) => item.key === 'ai_custom_base_url'); return row ? String(row.value || '').trim() : ''; }

// Spreadsheets created before the custom provider have no ai_custom_base_url row yet.
function aiStoreBaseUrl_(baseUrl) {
  if (readAll_('settings').some((item) => item.key === 'ai_custom_base_url')) updateRow_('settings', 'ai_custom_base_url', { value: baseUrl });
  else appendRow_('settings', { key: 'ai_custom_base_url', value: baseUrl });
}

// Settings sheets created before a key existed have no row for it yet.
// Any row counts, deleted ones included: their amounts are in the current currency too.
function hasTransactions_() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('transactions');
  return !!sheet && sheet.getLastRow() > 1;
}

function upsertSetting_(key, value) {
  if (readAll_('settings').some((item) => item.key === key)) updateRow_('settings', key, { value: value });
  else appendRow_('settings', { key: key, value: value });
}

function updateGeneralSettings(payload) {
  return apiCall_(function () {
    requireOwner_();
    const weekStart = String(payload && payload.weekStart || '');
    const timezone = String(payload && payload.timezone || '');
    const currency = String(payload && payload.currency || '');
    if (GENERAL_WEEK_STARTS.indexOf(weekStart) < 0 || !isUsableTimezone_(timezone) || !Object.prototype.hasOwnProperty.call(GENERAL_CURRENCIES, currency)) throw appError_('VALIDATION_ERROR', 'ค่าที่เลือกไม่ถูกต้อง');
    return withMasterLock_(function () {
      requireOwner_();
      // Stored amounts carry no currency, so changing it would relabel them; it is fixed once any transaction exists.
      if (currency !== appGeneralSettings_().currency && hasTransactions_()) throw appError_('CURRENCY_LOCKED', 'มีรายการแล้ว ไม่สามารถเปลี่ยนสกุลเงินได้');
      upsertSetting_('week_start', weekStart);
      upsertSetting_('timezone', timezone);
      upsertSetting_('currency', currency);
      return generalSettingsFrom_({ week_start: weekStart, timezone: timezone, currency: currency });
    });
  });
}

function updateAiSettings(payload) {
  return apiCall_(function(){requireOwner_();const config=aiValidatedConfig_(payload,aiStoredBaseUrl_());const tested=aiConnectionTest_(config);return withMasterLock_(function () { requireOwner_();ensureSchema_();updateRow_('settings','ai_provider',{value:config.provider});updateRow_('settings','ai_model',{value:config.model});updateRow_('settings','ai_effort',{value:config.effort});updateRow_('settings','ai_thinking',{value:config.thinking});return tested;});});
}

function createCategory(payload) {
  return apiCall_(function(){requireOwner_();payload=payload||{};const business=findById_('businesses',payload.businessId);const nameTh=String(payload.nameTh||'').trim();const nameEn=String(payload.nameEn||'').trim();const slug=businessIdFromName_(nameEn);if(!business||!isTrue_(business.active)||['income','expense'].indexOf(payload.type)<0||!nameTh||!slug)throw appError_('VALIDATION_ERROR','ข้อมูลหมวดหมู่ไม่ถูกต้อง');const lock=LockService.getScriptLock();lock.waitLock(30000);try{const rows=readAll_('categories');const base=payload.businessId+'_'+slug;let id=base,suffix=2;while(rows.some((item)=>item.id===id))id=base+'_'+suffix++;const same=rows.filter((item)=>item.businessId===payload.businessId&&item.type===payload.type);appendRow_('categories',{id:id,businessId:payload.businessId,type:payload.type,nameTh:nameTh,nameEn:nameEn,keywords:String(payload.keywords||'').trim(),sortOrder:same.reduce((max,item)=>Math.max(max,Number(item.sortOrder)||0),0)+1,active:true});return{id:id};}finally{lock.releaseLock();}});
}

function updateCategory(payload) {
  return apiCall_(function () { return withMasterLock_(function () {requireOwner_();payload=payload||{};const category=findById_('categories',payload.id);const patch=payload.patch||{};const allowed=['nameTh','nameEn','keywords','sortOrder'];if(!category||Object.keys(patch).length===0||Object.keys(patch).some((key)=>allowed.indexOf(key)<0))throw appError_('VALIDATION_ERROR','ข้อมูลหมวดหมู่ไม่ถูกต้อง');const changes={};Object.keys(patch).forEach((key)=>{changes[key]=key==='sortOrder'?Number(patch[key]):String(patch[key]||'').trim();});if((Object.prototype.hasOwnProperty.call(changes,'nameTh')&&!changes.nameTh)||(Object.prototype.hasOwnProperty.call(changes,'sortOrder')&&(!Number.isInteger(changes.sortOrder)||changes.sortOrder<1)))throw appError_('VALIDATION_ERROR','ข้อมูลหมวดหมู่ไม่ถูกต้อง');updateRow_('categories',category.id,changes);return{id:category.id};}); });
}

function archiveCategory(payload) {
  return apiCall_(function () { return withMasterLock_(function () {requireOwner_();const category=payload&&findById_('categories',payload.id);if(!category)throw appError_('NOT_FOUND','ไม่พบหมวดหมู่นี้');updateRow_('categories',category.id,{active:false});return{id:category.id};}); });
}

function normalizeEmail_(value) { return String(value || '').trim().toLowerCase(); }

function createUser(payload) {
  return apiCall_(function(){requireOwner_();payload=payload||{};const email=normalizeEmail_(payload.email);const displayName=String(payload.displayName||'').trim();if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||!displayName||['owner','member'].indexOf(payload.role)<0)throw appError_('VALIDATION_ERROR','ข้อมูลผู้ใช้ไม่ถูกต้อง');const lock=LockService.getScriptLock();lock.waitLock(30000);try{if(readAll_('users').some((item)=>normalizeEmail_(item.email)===email))throw appError_('CONFLICT','ผู้ใช้นี้มีอยู่แล้ว');appendRow_('users',{email:email,displayName:displayName,role:payload.role,active:true,createdAt:Utilities.formatDate(new Date(),appTimezone_(),"yyyy-MM-dd'T'HH:mm:ssXXX")});return{email:email};}finally{lock.releaseLock();}});
}

function updateUser(payload) {
  return apiCall_(function(){requireOwner_();payload=payload||{};const email=normalizeEmail_(payload.email);const patch=payload.patch||{};const keys=Object.keys(patch);if(!email||keys.length===0||keys.some((key)=>['role','active'].indexOf(key)<0)||(Object.prototype.hasOwnProperty.call(patch,'role')&&['owner','member'].indexOf(patch.role)<0)||(Object.prototype.hasOwnProperty.call(patch,'active')&&typeof patch.active!=='boolean'))throw appError_('VALIDATION_ERROR','ข้อมูลผู้ใช้ไม่ถูกต้อง');const lock=LockService.getScriptLock();lock.waitLock(30000);try{const user=findById_('users',email);if(!user)throw appError_('NOT_FOUND','ไม่พบผู้ใช้นี้');const remainsOwner=(patch.role===undefined?user.role:patch.role)==='owner'&&(patch.active===undefined?isTrue_(user.active):patch.active);if(user.role==='owner'&&isTrue_(user.active)&&!remainsOwner){const activeOwners=readAll_('users').filter((item)=>item.role==='owner'&&isTrue_(item.active));if(activeOwners.length<=1)throw appError_('LAST_OWNER','ต้องมีเจ้าของที่ใช้งานอย่างน้อยหนึ่งคน');}updateRow_('users',email,patch);return{email:email};}finally{lock.releaseLock();}});
}
