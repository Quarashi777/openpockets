// General app settings (week start, ...). Pure: turns settings rows into validated values with the current defaults.
const GENERAL_WEEK_STARTS = ['monday', 'sunday'];
// Commonly used IANA zones; the first one is the default and matches the original fixed Asia/Bangkok.
const GENERAL_TIMEZONES = ['Asia/Bangkok', 'Asia/Ho_Chi_Minh', 'Asia/Jakarta', 'Asia/Singapore', 'Asia/Manila', 'Asia/Shanghai', 'Asia/Tokyo', 'Asia/Seoul', 'Asia/Kolkata', 'Europe/London', 'America/New_York', 'UTC'];

function generalSettingsFrom_(settings) {
  const weekStart = String(settings && settings.week_start || '').trim();
  const timezone = String(settings && settings.timezone || '').trim();
  return {
    weekStart: GENERAL_WEEK_STARTS.indexOf(weekStart) >= 0 ? weekStart : 'monday',
    timezone: GENERAL_TIMEZONES.indexOf(timezone) >= 0 ? timezone : GENERAL_TIMEZONES[0]
  };
}

// The owner's timezone for "today" and timestamps. Never the Apps Script project zone; falls back to the default
// before the settings sheet exists (initializeSheets_).
function appTimezone_() {
  let rows;
  try { rows = readAll_('settings'); } catch (error) { return GENERAL_TIMEZONES[0]; }
  return generalSettingsFrom_(rows.reduce((result, item) => { result[item.key] = item.value; return result; }, {})).timezone;
}
