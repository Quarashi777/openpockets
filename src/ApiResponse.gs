function successResponse_(data) {
  return { ok: true, data: data };
}

function appError_(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function apiCall_(callback) {
  try {
    return successResponse_(callback());
  } catch (error) {
    const permissionFailure = !error.code && /permission|access denied|insufficient/i.test(String(error && error.message || ''));
    const code = error && error.code ? error.code : permissionFailure ? 'DATA_ACCESS_DENIED' : 'INTERNAL_ERROR';
    const message = error && error.code ? error.message : permissionFailure ? 'บัญชีนี้ไม่มีสิทธิ์เข้าถึงข้อมูล กรุณาติดต่อเจ้าของ' : 'เกิดข้อผิดพลาด กรุณาลองใหม่';
    if (!error || !error.code) console.error(error);
    return { ok: false, error: { code: code, message: message } };
  }
}
