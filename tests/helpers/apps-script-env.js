const fs = require('node:fs');
const vm = require('node:vm');

function loadAppsScript(files, globals = {}) {
  const context = vm.createContext({ ...globals });

  for (const file of files) {
    vm.runInContext(fs.readFileSync(file, 'utf8'), context, { filename: file });
  }

  return context;
}

module.exports = { loadAppsScript };
