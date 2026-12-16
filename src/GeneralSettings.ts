// General app settings (week start, ...). Pure: turns settings rows into validated values with the current defaults.
const GENERAL_WEEK_STARTS = ['monday', 'sunday'];
// The default zone first (the original fixed Asia/Bangkok); the client offers every IANA zone and falls back to this list.
const GENERAL_TIMEZONES = ['Asia/Bangkok', 'Asia/Ho_Chi_Minh', 'Asia/Jakarta', 'Asia/Singapore', 'Asia/Manila', 'Asia/Shanghai', 'Asia/Tokyo', 'Asia/Seoul', 'Asia/Kolkata', 'Europe/London', 'America/New_York', 'UTC'];

// Amounts are stored as integers of 1/100, so only currencies with at most two decimals are offered (no KWD, BHD, ...).
// unit is the word shown after amounts in the Thai UI; currencies without a Thai word show their code.
const GENERAL_CURRENCIES: Record<string, CurrencyFormat> = {
  THB: { symbol: '฿', decimals: 2, name: 'Thai Baht', unit: 'บาท' },
  USD: { symbol: '$', decimals: 2, name: 'US Dollar', unit: 'USD' },
  EUR: { symbol: '€', decimals: 2, name: 'Euro', unit: 'EUR' },
  GBP: { symbol: '£', decimals: 2, name: 'British Pound', unit: 'GBP' },
  JPY: { symbol: '¥', decimals: 0, name: 'Japanese Yen', unit: 'JPY' },
  CNY: { symbol: 'CN¥', decimals: 2, name: 'Chinese Yuan', unit: 'CNY' },
  KRW: { symbol: '₩', decimals: 0, name: 'South Korean Won', unit: 'KRW' },
  SGD: { symbol: 'S$', decimals: 2, name: 'Singapore Dollar', unit: 'SGD' },
  MYR: { symbol: 'RM', decimals: 2, name: 'Malaysian Ringgit', unit: 'MYR' },
  IDR: { symbol: 'Rp', decimals: 2, name: 'Indonesian Rupiah', unit: 'IDR' },
  PHP: { symbol: '₱', decimals: 2, name: 'Philippine Peso', unit: 'PHP' },
  VND: { symbol: '₫', decimals: 0, name: 'Vietnamese Dong', unit: 'VND' },
  INR: { symbol: '₹', decimals: 2, name: 'Indian Rupee', unit: 'INR' }
};

// The app-wide UI language (settings.language, docs/23). A sheet without the row reads as Thai, so installs made
// before the language setting keep their screens; setupOpenPockets writes en for a new install.
const APP_LANGUAGES = ['en', 'th', 'ja'];
const APP_DEFAULT_LANGUAGE = 'th';

function appLanguageFrom_(settings: SettingsMap | null | undefined): string {
  const language = String(settings && settings.language || '').trim();
  return APP_LANGUAGES.indexOf(language) >= 0 ? language : APP_DEFAULT_LANGUAGE;
}

// Stores the app-wide language; the caller holds the master lock and has checked the owner.
function saveAppLanguage_(language: string): string {
  if (APP_LANGUAGES.indexOf(language) < 0) throw appError_('VALIDATION_ERROR', 'ค่าที่เลือกไม่ถูกต้อง');
  upsertSetting_('language', language);
  return language;
}

function generalSettingsFrom_(settings: SettingsMap | null | undefined): GeneralSettings {
  const weekStart = String(settings && settings.week_start || '').trim();
  const timezone = String(settings && settings.timezone || '').trim();
  const currency = String(settings && settings.currency || '').trim();
  const code = Object.prototype.hasOwnProperty.call(GENERAL_CURRENCIES, currency) ? currency : 'THB';
  const info = GENERAL_CURRENCIES[code];
  return {
    weekStart: GENERAL_WEEK_STARTS.indexOf(weekStart) >= 0 ? weekStart as WeekStart : 'monday',
    timezone: isIanaTimezone_(timezone) ? timezone : GENERAL_TIMEZONES[0],
    currency: code,
    currencyFormat: { symbol: info.symbol, decimals: info.decimals, name: info.name, unit: info.unit }
  };
}

// A zone name the runtime's Intl accepts, written as a plain IANA id (Area/City or UTC), not an offset or abbreviation.
function isIanaTimezone_(zone: unknown): zone is string {
  if (typeof zone !== 'string' || !/^(?:UTC|[A-Za-z]+(?:\/[A-Za-z0-9_+-]+)+)$/.test(zone) || zone.length > 64) return false;
  let resolved: string;
  try { resolved = new Intl.DateTimeFormat('en-US', { timeZone: zone }).resolvedOptions().timeZone; } catch (error) { return false; }
  // Intl ignores case; a wrongly cased name such as asia/tokyo is not kept.
  return resolved === zone || resolved.toLowerCase() !== zone.toLowerCase();
}

// Minutes east of UTC for zone at date, from Intl.
function timezoneOffsetMinutes_(zone: string, date: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(date)
    .reduce((result: Record<string, number>, part) => { result[part.type] = Number(part.value); return result; }, {});
  const local = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return Math.round((local - Math.floor(date.getTime() / 1000) * 1000) / 60000);
}

// Saving also needs Utilities.formatDate to know the zone: it silently uses GMT for names it does not know,
// which would shift "today" and timestamps, so its offset must match Intl's.
function isUsableTimezone_(zone: unknown): boolean {
  if (!isIanaTimezone_(zone)) return false;
  const now = new Date();
  const match = /^([+-])(\d{2}):(\d{2})$|^Z$/.exec(String(Utilities.formatDate(now, zone, 'XXX')));
  if (!match) return false;
  const minutes = match[1] ? (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3])) : 0;
  return minutes === timezoneOffsetMinutes_(zone, now);
}

function generalCurrencyOptions_(): { code: string; symbol: string; name: string }[] {
  return Object.keys(GENERAL_CURRENCIES).map((code) => ({ code: code, symbol: GENERAL_CURRENCIES[code].symbol, name: GENERAL_CURRENCIES[code].name }));
}

// The owner's general settings for server work. Falls back to the defaults before the settings sheet exists (initializeSheets_).
function appGeneralSettings_(): GeneralSettings {
  let rows: SettingRow[];
  try { rows = readAll_('settings'); } catch (error) { return generalSettingsFrom_({}); }
  return generalSettingsFrom_(rows.reduce((result: SettingsMap, item) => { result[item.key] = item.value; return result; }, {}));
}

// The owner's timezone for "today" and timestamps. Never the Apps Script project zone.
function appTimezone_(): string { return appGeneralSettings_().timezone; }
