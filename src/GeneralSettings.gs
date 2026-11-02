// General app settings (week start, ...). Pure: turns settings rows into validated values with the current defaults.
const GENERAL_WEEK_STARTS = ['monday', 'sunday'];
// Commonly used IANA zones; the first one is the default and matches the original fixed Asia/Bangkok.
const GENERAL_TIMEZONES = ['Asia/Bangkok', 'Asia/Ho_Chi_Minh', 'Asia/Jakarta', 'Asia/Singapore', 'Asia/Manila', 'Asia/Shanghai', 'Asia/Tokyo', 'Asia/Seoul', 'Asia/Kolkata', 'Europe/London', 'America/New_York', 'UTC'];

// Amounts are stored as integers of 1/100, so only currencies with at most two decimals are offered (no KWD, BHD, ...).
// unit is the word shown after amounts in the Thai UI; currencies without a Thai word show their code.
const GENERAL_CURRENCIES = {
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

function generalSettingsFrom_(settings) {
  const weekStart = String(settings && settings.week_start || '').trim();
  const timezone = String(settings && settings.timezone || '').trim();
  const currency = String(settings && settings.currency || '').trim();
  const code = Object.prototype.hasOwnProperty.call(GENERAL_CURRENCIES, currency) ? currency : 'THB';
  const info = GENERAL_CURRENCIES[code];
  return {
    weekStart: GENERAL_WEEK_STARTS.indexOf(weekStart) >= 0 ? weekStart : 'monday',
    timezone: GENERAL_TIMEZONES.indexOf(timezone) >= 0 ? timezone : GENERAL_TIMEZONES[0],
    currency: code,
    currencyFormat: { symbol: info.symbol, decimals: info.decimals, name: info.name, unit: info.unit }
  };
}

function generalCurrencyOptions_() {
  return Object.keys(GENERAL_CURRENCIES).map((code) => ({ code: code, symbol: GENERAL_CURRENCIES[code].symbol, name: GENERAL_CURRENCIES[code].name }));
}

// The owner's general settings for server work. Falls back to the defaults before the settings sheet exists (initializeSheets_).
function appGeneralSettings_() {
  let rows;
  try { rows = readAll_('settings'); } catch (error) { return generalSettingsFrom_({}); }
  return generalSettingsFrom_(rows.reduce((result, item) => { result[item.key] = item.value; return result; }, {}));
}

// The owner's timezone for "today" and timestamps. Never the Apps Script project zone.
function appTimezone_() { return appGeneralSettings_().timezone; }
