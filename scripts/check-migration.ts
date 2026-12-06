// Compares the built output with the Apps Script code of a git ref: npm run check:migration -- <ref> (it builds first,
// so dist/ is never stale). A ref from before the TypeScript migration is read as its JavaScript sources (.gs); a ref
// that already has TypeScript sources is built in a temporary git worktree and its dist/ is compared.
// 1. The global names (top-level functions, and const/let/var) of every project must match exactly: google.script.run,
//    the editor and triggers find functions by name, so a missing one fails only in production.
// 2. The code of every top-level statement is compared as a syntax tree (comments, formatting and parentheses ignored),
//    so any change in what runs is listed.
// 3. The HTML and manifest files must be identical (line endings aside: a Windows checkout may hold CRLF); an HTML file
//    that is a single <script> element (built from src/client) must hold the same syntax tree.
// 4. The launcher (docs/launcher): the built page must equal the old page outside its <script> elements, and each
//    script must hold the same syntax tree as the old one.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import * as acorn from 'acorn';

interface TopLevelStatement {
  file: string;
  kind: string;
  names: string[];
  label: string;
  tree: string;
}

const ref = process.argv[2];
if (!ref) throw new Error('Usage: node scripts/check-migration.ts <git ref before the migration>');
const root = path.resolve(import.meta.dirname, '..');
const PROJECTS = [
  { name: 'app', before: 'src/', after: 'dist/' },
  { name: 'setup-split spike', before: 'spike/setup-split/', after: 'spike/setup-split/dist/' }
];
// The home-screen launcher page: its <script> elements were moved to docs/launcher/*.ts and the build puts them back.
const LAUNCHER = { before: 'docs/launcher/index.html', after: 'docs/launcher/dist/index.html' };

const git = (args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
let refFiles = git(['ls-tree', '-r', '--name-only', ref]).split('\n').filter(Boolean);
let readRef = (file: string) => git(['show', `${ref}:${file}`]);
let cleanup = () => {};

function walk(directory: string): string[] {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const absolutePath = path.join(directory, entry.name);
    return entry.isDirectory() ? walk(absolutePath) : [absolutePath];
  });
}

function strip(node: acorn.Node) {
  return JSON.stringify(node, (key, value: unknown) => (['start', 'end', 'loc', 'range', 'raw'].includes(key) ? undefined : value));
}

// A "use strict" directive is left out of the comparison (the build keeps the one TypeScript adds) and counted.
let strictDirectives = 0;
const notStrictDirective = (node: acorn.Node) => {
  if ((node as acorn.ExpressionStatement).directive !== 'use strict') return true;
  strictDirectives += 1;
  return false;
};

function statements(code: string, file: string): TopLevelStatement[] {
  return acorn.parse(code, { ecmaVersion: 'latest', sourceType: 'script', locations: false }).body.filter(notStrictDirective).map((node, index) => {
    // Declarations in these scripts always name a plain identifier (no destructuring, no anonymous default export).
    const names = node.type === 'FunctionDeclaration' || node.type === 'ClassDeclaration' ? [node.id.name]
      : node.type === 'VariableDeclaration' ? node.declarations.map((declaration) => (declaration.id as acorn.Identifier).name) : [];
    return { file, kind: node.type === 'FunctionDeclaration' ? 'function' : node.type === 'VariableDeclaration' ? node.kind : node.type,
      names, label: names.length ? names.join(', ') : `${node.type} #${index + 1}`, tree: strip(node) };
  });
}

// A TypeScript ref: build it, then present its dist/ as the ref's files (X.js as X.gs under the project's source folder).
if (refFiles.includes('src/Code.ts')) {
  // The ref is built with this checkout's node_modules (linked by a junction), so it assumes the same dependencies.
  // If a run is killed, remove the folder with `git worktree remove --force <folder>` (or `git worktree prune` after
  // unlinking node_modules): a tool that deletes recursively would follow the junction into the real node_modules.
  const worktree = fs.mkdtempSync(path.join(os.tmpdir(), 'check-migration-'));
  const modules = path.join(worktree, 'node_modules');
  let added = false;
  // Each step is undone only if it happened, and every step is tried even if an earlier one fails.
  cleanup = () => {
    try { if (fs.existsSync(modules)) fs.unlinkSync(modules); } catch (error) { console.error(error); } // the junction only, never its target
    try { if (added) git(['worktree', 'remove', '--force', worktree]); } catch (error) { console.error(error); }
    if (fs.existsSync(worktree) && !fs.existsSync(modules)) fs.rmSync(worktree, { recursive: true, force: true });
  };
  try {
    git(['worktree', 'add', '--detach', worktree, ref]);
    added = true;
    fs.symlinkSync(path.join(root, 'node_modules'), modules, 'junction');
    execFileSync(process.execPath, [path.join(worktree, 'scripts', 'build.ts')], { cwd: worktree, stdio: ['ignore', 'ignore', 'inherit'] });
    const built = new Map<string, string>();
    for (const project of PROJECTS) {
      const dir = path.join(worktree, project.after);
      for (const file of walk(dir)) {
        built.set(project.before + path.relative(dir, file).split(path.sep).join('/').replace(/\.js$/, '.gs'), fs.readFileSync(file, 'utf8'));
      }
    }
    built.set(LAUNCHER.before, fs.readFileSync(path.join(worktree, LAUNCHER.after), 'utf8'));
    refFiles = [...built.keys()];
    readRef = (file) => built.get(file)!;
  } finally {
    cleanup();
  }
  console.log(`built ${ref} in a temporary worktree`);
}

const lf = (text: string) => text.replace(/\r\n/g, '\n');
const treeOf = (code: string) => {
  const program = acorn.parse(code, { ecmaVersion: 'latest', sourceType: 'script' });
  program.body = program.body.filter(notStrictDirective);
  return strip(program);
};

let failures = 0;
const fail = (message: string) => { failures += 1; console.log('  NG ' + message); };

for (const project of PROJECTS) {
  console.log(`[${project.name}] ${ref}:${project.before} -> ${project.after}`);
  const beforeFiles = refFiles.filter((file) => file.startsWith(project.before) && /\.(gs|html|json)$/.test(file));
  const scripts = beforeFiles.filter((file) => file.endsWith('.gs'));
  const assets = beforeFiles.filter((file) => !file.endsWith('.gs'));
  const afterDir = path.join(root, project.after);
  const afterFiles = walk(afterDir).map((file) => path.relative(afterDir, file).split(path.sep).join('/')).sort();
  const afterScripts = afterFiles.filter((file) => file.endsWith('.js'));

  // The same files as before, nothing more (clasp pushes every file in dist): X.gs before is X.js after.
  const expectedFiles = beforeFiles.map((file) => file.slice(project.before.length).replace(/\.gs$/, '.js')).sort();
  if (JSON.stringify(expectedFiles) !== JSON.stringify(afterFiles)) fail(`files differ: before ${expectedFiles.join(' ')} / after ${afterFiles.join(' ')}`);

  const before = scripts.flatMap((file) => statements(readRef(file), file.slice(project.before.length)));
  const after = afterScripts.flatMap((file) => statements(fs.readFileSync(path.join(afterDir, file), 'utf8'), file.replace(/\.js$/, '.gs')));

  for (const kind of ['function', 'const', 'let', 'var', 'ClassDeclaration']) {
    const list = (items: TopLevelStatement[]) => items.filter((item) => item.kind === kind).flatMap((item) => item.names.map((name) => item.file + ':' + name)).sort();
    const beforeNames = list(before);
    const afterNames = list(after);
    const missing = beforeNames.filter((name) => afterNames.indexOf(name) < 0);
    const added = afterNames.filter((name) => beforeNames.indexOf(name) < 0);
    if (missing.length || added.length) fail(`${kind} names differ. missing: ${missing.join(' ') || '-'} / added: ${added.join(' ') || '-'}`);
    else if (beforeNames.length) console.log(`  OK ${beforeNames.length} top-level ${kind} names match`);
  }

  const afterByKey = new Map(after.map((item) => [item.file + ':' + item.label, item]));
  const changed = before.filter((item) => { const other = afterByKey.get(item.file + ':' + item.label); return !other || other.tree !== item.tree; });
  const order = (items: TopLevelStatement[]) => items.map((item) => item.file + ':' + item.label).join('\n');
  if (order(before) !== order(after)) fail('top-level statements are not in the same order');
  if (changed.length) changed.forEach((item) => fail(`code differs: ${item.file} ${item.label}`));
  else console.log(`  OK ${before.length} top-level statements have identical code`);

  // An HTML file that is one <script> element (the client scripts, built from src/client) is compared as a syntax tree.
  const scriptOf = (html: string) => { const m = lf(html).match(/^<script>\n([\s\S]*)<\/script>\n$/); return m && !m[1].includes('</script>') ? m[1] : null; };
  for (const file of assets) {
    const target = path.join(afterDir, file.slice(project.before.length));
    const before = lf(readRef(file));
    const after = fs.existsSync(target) ? lf(fs.readFileSync(target, 'utf8')) : null;
    const beforeScript = scriptOf(before);
    const afterScript = after === null ? null : scriptOf(after);
    const same = after !== null && (beforeScript !== null && afterScript !== null ? treeOf(beforeScript) === treeOf(afterScript) : after === before);
    if (!same) fail(`asset differs: ${file}`);
  }
  if (assets.length) console.log(`  checked ${assets.length} HTML/manifest files`);
}

// The launcher: the page outside its <script> elements must be identical, and each script must hold the same syntax tree.
console.log(`[launcher] ${ref}:${LAUNCHER.before} -> ${LAUNCHER.after}`);
if (refFiles.includes(LAUNCHER.before)) {
  const scriptElement = /<script>\n([\s\S]*?)<\/script>\n/g;
  const split = (html: string) => ({ page: html.replace(scriptElement, '<script></script>\n'), scripts: [...html.matchAll(scriptElement)].map((match) => treeOf(match[1])) });
  const before = split(lf(readRef(LAUNCHER.before)));
  const after = split(lf(fs.readFileSync(path.join(root, LAUNCHER.after), 'utf8')));
  if (before.page !== after.page) fail('launcher page differs outside its scripts');
  else if (JSON.stringify(before.scripts) !== JSON.stringify(after.scripts)) fail('launcher scripts differ');
  else console.log(`  OK the page and its ${before.scripts.length} scripts match`);
} else fail(`${LAUNCHER.before} is not in ${ref}`);

console.log(`"use strict" directives left out of the comparison: ${strictDirectives}`);

if (failures) {
  console.log(`${failures} difference(s)`);
  process.exitCode = 1;
} else console.log('no differences');
