function successResponse_<T>(data: T): ApiResponse<T> {
  return { ok: true, data: data };
}

function appError_(code: string, message: string): AppError {
  const error = new Error(message) as AppError;
  error.code = code;
  return error;
}

// Every execution, also a user's run of the hosted app, logs into the deploying owner's project (docs/design/hosted-app.md 2):
// log text goes through this, so emails and long tokens with a digit (file ids, API keys) never reach that log; long plain
// words such as function names stay. It is a last guard, not a filter for data: pass only error names, messages and counts.
function logSafe_(value: unknown): string {
  return String(value === undefined ? '' : value).replace(/[^\s@<>"',;:()\[\]{}]+@[^\s@<>"',;:()\[\]{}]+/g, '<email>').replace(/[A-Za-z0-9_\-.]{25,}/g, (token) => (/[0-9]/.test(token) ? '<token>' : token)).slice(0, 500);
}

function apiCall_<T>(callback: () => T): ApiResponse<T> {
  try {
    return successResponse_(callback());
  } catch (error) {
    const permissionFailure = !(error && (error as AppError).code) && /permission|access denied|insufficient/i.test(String(error && (error as AppError).message || ''));
    const code = error && (error as AppError).code ? (error as AppError).code : permissionFailure ? 'DATA_ACCESS_DENIED' : 'INTERNAL_ERROR';
    const message = error && (error as AppError).code ? (error as AppError).message : permissionFailure ? 'บัญชีนี้ไม่มีสิทธิ์เข้าถึงข้อมูล กรุณาติดต่อเจ้าของ' : 'เกิดข้อผิดพลาด กรุณาลองใหม่';
    if (!error || !(error as AppError).code) console.error(logSafe_(error && (error as Error).name ? (error as Error).name + ': ' + (error as Error).message : error));
    return { ok: false, error: { code: code, message: message } };
  }
}
