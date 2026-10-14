const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function subject() {
  const source = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'ApiResponse.gs'), 'utf8');
  const context = vm.createContext({ console:{ error(){} } });
  vm.runInContext(source, context);
  return context;
}

test('server data permission failures return a safe distinct error', () => {
  const result = subject().apiCall_(() => { throw new Error('You do not have permission to access secret@example.com'); });
  assert.equal(result.ok, false);
  assert.deepEqual(JSON.parse(JSON.stringify(result.error)), { code:'DATA_ACCESS_DENIED',message:'บัญชีนี้ไม่มีสิทธิ์เข้าถึงข้อมูล กรุณาติดต่อเจ้าของ' });
});
