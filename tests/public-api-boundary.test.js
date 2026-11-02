const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

test('only authenticated application endpoints and doGet are client callable', () => {
  const allowed = new Set(['doGet', 'getBootstrap', 'createBusiness', 'archiveBusiness', 'getAdminData', 'updateAiSettings', 'listAiModels', 'registerAiKey', 'createCategory', 'updateCategory', 'archiveCategory', 'createUser', 'updateUser', 'getDashboard', 'getProfitLoss', 'analyzeReceipt', 'listTransactions', 'createTransaction', 'getTransactionDetail', 'updateTransaction', 'deleteTransaction', 'findDuplicateReceiptItems', 'runEnsureSchema', 'compareReceiptModels', 'updateGeneralSettings']);
  const root = path.resolve(__dirname, '../src');
  for (const file of fs.readdirSync(root).filter(name => name.endsWith('.gs'))) {
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    for (const match of source.matchAll(/^function (\w+)\(/gm)) {
      assert.ok(match[1].endsWith('_') || allowed.has(match[1]), `${file}: ${match[1]} exposes an internal function`);
    }
  }
});
