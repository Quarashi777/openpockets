function isTrue_(value: unknown): boolean {
  return value === true || String(value).toUpperCase() === 'TRUE';
}

// Before the first setup there is no users sheet: point to the setup instead of an internal or read error.
function requireSetup_(): void {
  if (!dataSpreadsheet_().getSheetByName('users')) throw appError_('SETUP_REQUIRED', 'ยังไม่ได้ตั้งค่าระบบ กรุณาให้เจ้าของรัน setupOpenPockets ในตัวแก้ไข Apps Script ก่อน');
}

function requireUser_(users?: UserRow[]): AppUser {
  if (!users) requireSetup_();
  const email = String(Session.getActiveUser().getEmail() || '').trim().toLowerCase();
  const user = (users || readAll_('users')).find((candidate) => String(candidate.email).trim().toLowerCase() === email);
  if (!email || !user || !isTrue_(user.active)) throw appError_('UNAUTHORIZED', 'ไม่มีสิทธิ์เข้าใช้งาน');
  return { email: email, displayName: user.displayName, role: user.role };
}

// Given the users rows already read (readDashboardBatch_), it checks them instead of reading the sheet again.
function requireOwner_(users?: UserRow[]): AppUser {
  const user = requireUser_(users);
  if (user.role !== 'owner') throw appError_('UNAUTHORIZED', 'ไม่มีสิทธิ์เข้าใช้งาน');
  return user;
}
