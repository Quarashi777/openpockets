import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { loadAppsScript } from '../helpers/apps-script-env.ts';
import type { AppServer } from '../helpers/apps-script-env.ts';
import { loadClientI18n } from '../helpers/client-i18n.ts';

const root = path.resolve(import.meta.dirname, '..', '..');

test('periodBounds matches the server getPeriod_ range for every range and month boundary', () => {
  const client = vm.createContext({ console, Intl, Date, setTimeout, clearTimeout });loadClientI18n(client);
  vm.runInContext(fs.readFileSync(path.join(root, 'dist', 'ui', 'app.html'), 'utf8').replace(/<\/?script>/g, ''), client);
  // Called without a week start.
  const server = loadAppsScript([path.join(root, 'dist', 'DateService.js')]) as Omit<AppServer, 'getPeriod_'> & { getPeriod_(range: string, anchorDate: string, weekStart?: string): Period };
  const anchors = ['2026-01-01', '2026-02-28', '2024-02-29', '2026-03-31', '2026-08-30', '2026-09-01', '2026-10-13', '2026-12-31', '2027-01-01'];
  for (const range of ['day', 'week', 'month']) {
    for (const anchor of anchors) {
      const period = server.getPeriod_(range, anchor);
      assert.deepEqual(JSON.parse(JSON.stringify(client.periodBounds(range, anchor))), { from: period.from, to: period.to }, `${range} ${anchor}`);
    }
  }
});
