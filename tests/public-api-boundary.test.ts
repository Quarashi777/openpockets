import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

test('only authenticated application endpoints and doGet are client callable', () => {
  const allowed = new Set(['doGet', 'getSavings', 'createSavingsGoal', 'deleteSavingsGoal', 'createSavingsEntry', 'getSavingsUsage', 'updateSavingsEntry', 'deleteSavingsEntry', 'setOpeningCash', 'getBootstrap', 'createBusiness', 'archiveBusiness', 'getAdminData', 'updateAiSettings', 'listAiModels', 'registerAiKey', 'createCategory', 'updateCategory', 'archiveCategory', 'createUser', 'updateUser', 'getDashboard', 'getProfitLoss', 'analyzeReceipt', 'listTransactions', 'createTransaction', 'getTransactionDetail', 'updateTransaction', 'deleteTransaction', 'findDuplicateReceiptItems', 'runEnsureSchema', 'compareReceiptModels', 'updateGeneralSettings', 'startOpenPockets', 'getWelcome', 'joinHousehold', 'getMyAccount', 'registerMyAiKey', 'getReceiptImage', 'setupOpenPockets', 'inspectDataSpreadsheet', 'backupSpreadsheet', 'copyToDataSpreadsheet', 'compareDataSpreadsheet', 'protectMasterSheets', 'inspectMasterSheetProtection', 'switchToDataSpreadsheet']);
  const root = path.resolve(import.meta.dirname, '../dist');
  for (const file of fs.readdirSync(root).filter(name => name.endsWith('.js'))) {
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    for (const match of source.matchAll(/^function (\w+)\(/gm)) {
      assert.ok(match[1].endsWith('_') || allowed.has(match[1]), `${file}: ${match[1]} exposes an internal function`);
    }
  }
});

// google.script.run reaches top-level functions without a trailing _; a top-level var holding a function would be a global
// too, so none may exist (P9-M4: in the hosted app anyone with a Google account can call what is exposed).
test('no top-level var or global assignment exposes a function under another name', () => {
  const root = path.resolve(import.meta.dirname, '../dist');
  for (const file of fs.readdirSync(root).filter(name => name.endsWith('.js'))) {
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    assert.doesNotMatch(source, /^var \w+\s*=\s*(?:async\s+)?(?:function\b|\([^)]*\)\s*=>|\w+\s*=>)/m, file);
    assert.doesNotMatch(source, /^(?:this|globalThis)\.\w+\s*=/m, file);
  }
});
