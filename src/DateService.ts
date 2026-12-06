const THAI_MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
const THAI_MONTH_SHORT = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const THAI_WEEKDAYS = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];

function parseDateString_(value: string): Date {
  const parts = value.split('-').map(Number);
  return new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
}

function dateString_(date: Date): string {
  return [date.getUTCFullYear(), String(date.getUTCMonth() + 1).padStart(2, '0'), String(date.getUTCDate()).padStart(2, '0')].join('-');
}

// Days since the start of the week; weekStart is 'monday' (the default) or 'sunday'.
function weekOffset_(date: Date, weekStart: string): number {
  return (date.getUTCDay() + (weekStart === 'sunday' ? 0 : 6)) % 7;
}

function weekStartDateString_(value: string, weekStart: string): string {
  const date = parseDateString_(value);
  date.setUTCDate(date.getUTCDate() - weekOffset_(date, weekStart));
  return dateString_(date);
}

function getPeriod_(range: string, anchorDate: string, weekStart: string): Period {
  const anchor = parseDateString_(anchorDate);
  const year = anchor.getUTCFullYear();
  const month = anchor.getUTCMonth();
  let from: Date;
  let to: Date;
  let buckets: PeriodBucket[] = [];
  let label: string;
  if (range === 'day') {
    from = new Date(Date.UTC(year, month, 1));
    to = new Date(Date.UTC(year, month + 1, 0));
    for (let day = 1; day <= to.getUTCDate(); day += 1) {
      const date = new Date(Date.UTC(year, month, day));
      buckets.push({ key: dateString_(date), label: String(day) });
    }
    label = THAI_MONTHS[month] + ' ' + year;
  } else if (range === 'week') {
    const monthStart = new Date(Date.UTC(year, month, 1));
    const monthEnd = new Date(Date.UTC(year, month + 1, 0));
    from = new Date(monthStart.getTime() - weekOffset_(monthStart, weekStart) * 86400000);
    to = new Date(monthEnd.getTime() + (6 - weekOffset_(monthEnd, weekStart)) * 86400000);
    for (let weekStart = new Date(from); weekStart <= to; weekStart.setUTCDate(weekStart.getUTCDate() + 7)) {
      const weekEnd = new Date(weekStart.getTime() + 6 * 86400000);
      buckets.push({ key: dateString_(weekStart), to: dateString_(weekEnd), label: (weekStart.getUTCMonth() + 1) + '/' + weekStart.getUTCDate() + '–' + (weekEnd.getUTCMonth() + 1) + '/' + weekEnd.getUTCDate() });
    }
    label = THAI_MONTHS[month] + ' ' + year;
  } else if (range === 'month') {
    from = new Date(Date.UTC(year, 0, 1));
    to = new Date(Date.UTC(year, 11, 31));
    buckets = THAI_MONTH_SHORT.map((monthLabel, index) => ({ key: year + '-' + String(index + 1).padStart(2, '0'), label: monthLabel }));
    label = String(year);
  } else {
    throw new Error('Invalid range');
  }
  return { from: dateString_(from), to: dateString_(to), label: label, range: range, buckets: buckets, weekStart: weekStart === 'sunday' ? 'sunday' : 'monday' };
}
