import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';

function subject() {
  const source = fs.readFileSync(path.resolve(import.meta.dirname, '..', 'dist', 'ApiResponse.js'), 'utf8');
  const context = vm.createContext({ console:{ error(){} } });
  vm.runInContext(source, context);
  return context;
}

test('server data permission failures return a safe distinct error', () => {
  const result = subject().apiCall_(() => { throw new Error('You do not have permission to access secret@example.com'); });
  assert.equal(result.ok, false);
  assert.deepEqual(JSON.parse(JSON.stringify(result.error)), { code:'DATA_ACCESS_DENIED',message:'บัญชีนี้ไม่มีสิทธิ์เข้าถึงข้อมูล กรุณาติดต่อเจ้าของ' });
});

test('a thrown null or undefined still becomes the generic error response (#83)', () => {
  const context = subject();
  for (const value of [null, undefined]) {
    assert.deepEqual(JSON.parse(JSON.stringify(context.apiCall_(() => { throw value; }))), { ok: false, error: { code: 'INTERNAL_ERROR', message: 'เกิดข้อผิดพลาด กรุณาลองใหม่' } }, String(value));
  }
});
