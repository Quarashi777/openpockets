import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

// The client reaches the server only through apiRequest(name, args) in src/client/app.ts (built into dist/ui/app.html). ClientApi in
// src/types/api.d.ts lists those functions with their argument and result types, and tsc checks the server
// functions against it; this test keeps that list equal to the names the HTML actually calls.
const root = path.resolve(import.meta.dirname, '..');
const ui = path.join(root, 'dist', 'ui');
const html = fs.readdirSync(ui).filter((name) => name.endsWith('.html') && name !== 'chartjs.html')
  .map((name) => fs.readFileSync(path.join(ui, name), 'utf8')).join('\n');

function clientApiNames() {
  const source = fs.readFileSync(path.join(root, 'src', 'types', 'api.d.ts'), 'utf8');
  const block = source.match(/\ninterface ClientApi \{\n([\s\S]*?)\n\}/)![1];
  return [...block.matchAll(/^ {2}(\w+): \(/gm)].map((match) => match[1]).sort();
}

test('the HTML calls exactly the server functions listed in ClientApi', () => {
  const called = [...new Set([...html.matchAll(/apiRequest\('(\w+)'/g)].map((match) => match[1]))].sort();
  assert.deepEqual(called, clientApiNames());
});

test('every server call goes through apiRequest with a literal function name', () => {
  assert.equal((html.match(/google\.script\.run/g) || []).length, 1);
  // The only apiRequest( not followed by a quoted name is its definition.
  assert.deepEqual(html.match(/apiRequest\((?!')/g), ['apiRequest(']);
  assert.match(html, /function apiRequest\(name, args, timeoutMs\) \{/);
});
