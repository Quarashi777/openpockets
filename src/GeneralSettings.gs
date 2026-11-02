// General app settings (week start, ...). Pure: turns settings rows into validated values with the current defaults.
const GENERAL_WEEK_STARTS = ['monday', 'sunday'];

function generalSettingsFrom_(settings) {
  const weekStart = String(settings && settings.week_start || '').trim();
  return { weekStart: GENERAL_WEEK_STARTS.indexOf(weekStart) >= 0 ? weekStart : 'monday' };
}
