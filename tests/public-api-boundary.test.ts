import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

test('only authenticated application endpoints and doGet are client callable', () => {
  const allowed = new Set(['doGet', 'getSavings', 'createSavingsGoal', 'deleteSavingsGoal', 'createSavingsEntry', 'getSavingsUsage', 'updateSavingsEntry', 'deleteSavingsEntry', 'setOpeningCash', 'getBootstrap', 'createBusiness', 'archiveBusiness', 'getAdminData', 'updateAiSettings', 'listAiModels', 'registerAiKey', 'createCategory', 'updateCategory', 'archiveCategory', 'createUser', 'updateUser', 'getDashboard', 'getProfitLoss', 'analyzeReceipt', 'listTransactions', 'createTransaction', 'getTransactionDetail', 'updateTransaction', 'deleteTransaction', 'findDuplicateReceiptItems', 'runEnsureSchema', 'compareReceiptModels', 'updateGeneralSettings', 'getReceiptImage', 'setupOpenPockets', 'inspectDataSpreadsheet', 'backupSpreadsheet', 'copyToDataSpreadsheet', 'compareDataSpreadsheet', 'protectMasterSheets', 'inspectMasterSheetProtection', 'switchToDataSpreadsheet', 'doPost', 'updateReceiptWriterUrl']);
  const root = path.resolve(import.meta.dirname, '../dist');
  for (const file of fs.readdirSync(root).filter(name => name.endsWith('.js'))) {
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    for (const match of source.matchAll(/^function (\w+)\(/gm)) {
      assert.ok(match[1].endsWith('_') || allowed.has(match[1]), `${file}: ${match[1]} exposes an internal function`);
    }
  }
});
