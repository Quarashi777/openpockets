const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const projectRoot = path.resolve(__dirname, '..');

test('Apps Script manifest uses V8 and the Bangkok timezone', () => {
  const manifestPath = path.join(projectRoot, 'src', 'appsscript.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  assert.equal(manifest.runtimeVersion, 'V8');
  assert.equal(manifest.timeZone, 'Asia/Bangkok');
  assert.equal(manifest.exceptionLogging, 'STACKDRIVER');
});

test('Apps Script manifest enables exactly one Sheets v4 Advanced Service', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(projectRoot, 'src', 'appsscript.json'), 'utf8'));
  const dependencies = manifest.dependencies || {};
  assert.equal(Array.isArray(dependencies.enabledAdvancedServices), true);
  assert.equal(Object.prototype.hasOwnProperty.call(dependencies, 'advancedServices'), false);
  assert.deepEqual(dependencies.enabledAdvancedServices, [{ userSymbol: 'Sheets', serviceId: 'sheets', version: 'v4' }]);
  assert.ok(manifest.oauthScopes.includes('https://www.googleapis.com/auth/spreadsheets'));
  assert.equal(JSON.stringify(manifest).match(/AIza|api[_-]?key|token|secret/ig), null);
});

test('local clasp connection and environment files are ignored', () => {
  const gitignore = fs.readFileSync(path.join(projectRoot, '.gitignore'), 'utf8');

  assert.match(gitignore, /^\.clasp\.json$/m);
  assert.match(gitignore, /^\.clasprc\.json$/m);
  assert.match(gitignore, /^\.env\.\*$/m);
  assert.match(gitignore, /^node_modules\/$/m);
});
