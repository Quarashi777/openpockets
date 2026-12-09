import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';

const root = path.join(import.meta.dirname, '..');
function loadDoGet(setFaviconUrl: (url: string) => unknown, email = 'member@example.com', effective = email) {
  const calls: string[] = [];
  const output = { setTitle() { return output; }, addMetaTag() { return output; }, setFaviconUrl(url: string) { calls.push(url); return setFaviconUrl(url); } };
  const bare = { text: '', setTitle() { return bare; } };
  const context = {
    console: { warn: (text: string) => calls.push('warn:' + text) },
    Session: { getActiveUser: () => ({ getEmail: () => email }), getEffectiveUser: () => ({ getEmail: () => effective }) },
    HtmlService: { createTemplateFromFile: () => ({ evaluate: () => output }), createHtmlOutput: (text: string) => { bare.text = text; return bare; } }
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(root, 'dist/AppIcon.js'), 'utf8') + '\n' + fs.readFileSync(path.join(root, 'dist/Code.js'), 'utf8') + '\nthis.doGet = doGet;', context);
  // The script copies doGet onto the context.
  return { doGet: (context as typeof context & { doGet: () => unknown }).doGet, output, bare, calls };
}

test('doGet sets the app icon from a public https URL of this repository', () => {
  const { doGet, output, calls } = loadDoGet(() => output);
  assert.equal(doGet(), output);
  assert.match(calls[0], /^https:\/\/raw\.githubusercontent\.com\/Quarashi777\/openpockets\/main\/docs\/launcher\/apple-touch-icon-180\.png$/);
  assert.ok(fs.existsSync(path.join(root, 'docs/launcher/apple-touch-icon-180.png')));
});

test('doGet still returns the page when setFaviconUrl rejects the URL', () => {
  const { doGet, output, calls } = loadDoGet(() => { throw new Error('Invalid argument'); });
  assert.equal(doGet(), output);
  assert.match(calls[1], /^warn:setFaviconUrl failed/);
});

test('doGet serves no app page when nobody is signed in (the receipt writer deployment)', () => {
  const { doGet, output, bare, calls } = loadDoGet(() => output, '', 'owner@example.com');
  assert.equal(doGet(), bare);
  assert.equal(bare.text, 'OpenPockets receipt writer');
  assert.deepEqual(calls, []);
});

test('doGet serves no app page to a signed-in visitor of a deployment that runs as someone else', () => {
  const { doGet, output, bare } = loadDoGet(() => output, 'member@example.com', 'owner@example.com');
  assert.equal(doGet(), bare);
});
