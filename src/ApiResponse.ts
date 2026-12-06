function successResponse_<T>(data: T): ApiResponse<T> {
  return { ok: true, data: data };
}

function appError_(code: string, message: string): AppError {
  const error = new Error(message) as AppError;
  error.code = code;
  return error;
}

function apiCall_<T>(callback: () => T): ApiResponse<T> {
  try {
    return successResponse_(callback());
  } catch (error) {
    const permissionFailure = !(error && (error as AppError).code) && /permission|access denied|insufficient/i.test(String(error && (error as AppError).message || ''));
    const code = error && (error as AppError).code ? (error as AppError).code : permissionFailure ? 'DATA_ACCESS_DENIED' : 'INTERNAL_ERROR';
    const message = error && (error as AppError).code ? (error as AppError).message : permissionFailure ? 'บัญชีนี้ไม่มีสิทธิ์เข้าถึงข้อมูล กรุณาติดต่อเจ้าของ' : 'เกิดข้อผิดพลาด กรุณาลองใหม่';
    if (!error || !(error as AppError).code) console.error(error);
    return { ok: false, error: { code: code, message: message } };
  }
}
