const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { loadAppsScript } = require('../helpers/apps-script-env');

const root = path.resolve(__dirname, '..', '..');

test('periodBounds matches the server getPeriod_ range for every range and month boundary', () => {
  const client = vm.createContext({ console, Intl, Date, setTimeout, clearTimeout });
  vm.runInContext(fs.readFileSync(path.join(root, 'src', 'ui', 'app.html'), 'utf8').replace(/<\/?script>/g, ''), client);
  const server = loadAppsScript([path.join(root, 'src', 'DateService.gs')]);
  const anchors = ['2026-01-01', '2026-02-28', '2024-02-29', '2026-03-31', '2026-08-30', '2026-09-01', '2026-10-13', '2026-12-31', '2027-01-01'];
  for (const range of ['day', 'week', 'month']) {
    for (const anchor of anchors) {
      const period = server.getPeriod_(range, anchor);
      assert.deepEqual(JSON.parse(JSON.stringify(client.periodBounds(range, anchor))), { from: period.from, to: period.to }, `${range} ${anchor}`);
    }
  }
});
