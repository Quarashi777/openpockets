function isTrue_(value: unknown): boolean {
  return value === true || String(value).toUpperCase() === 'TRUE';
}

function requireUser_(users?: UserRow[]): AppUser {
  const email = String(Session.getActiveUser().getEmail() || '').trim().toLowerCase();
  const user = (users || readAll_('users')).find((candidate) => String(candidate.email).trim().toLowerCase() === email);
  if (!email || !user || !isTrue_(user.active)) throw appError_('UNAUTHORIZED', 'ไม่มีสิทธิ์เข้าใช้งาน');
  return { email: email, displayName: user.displayName, role: user.role };
}

function requireOwner_(): AppUser {
  const user = requireUser_();
  if (user.role !== 'owner') throw appError_('UNAUTHORIZED', 'ไม่มีสิทธิ์เข้าใช้งาน');
  return user;
}
