// Builds what is pasted or pushed to Apps Script, into dist/ folders that Git ignores (npm run build).
// - The app (src/): tsc compiles each src/*.ts to dist/*.js on its own (no bundler), so every top-level function stays a
//   global that google.script.run, the editor's run menu and triggers find by name. The HTML and manifest files are
//   copied unchanged. src/client/<name>.ts becomes dist/ui/<name>.html, a single <script> element that
//   include_('ui/<name>') in index.html inserts as it is. dist/ui/chartjs.html is Chart.js from node_modules (the
//   version is pinned in package.json), wrapped the same way.
// - The setup-split spike (spike/setup-split/): Code.ts becomes spike/setup-split/dist/Code.js, next to its manifest.
// - The home-screen launcher (docs/launcher/): index.html with each <!-- script: <name> --> line replaced by the
//   compiled <name>.ts in a <script> element, written to docs/launcher/dist/ with its icon (not under dist/, which
//   clasp pushes as a whole).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const tsc = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc');
const PROJECTS = [
  { config: 'tsconfig.json', src: 'src', dist: 'dist' },
  { config: 'spike/setup-split/tsconfig.json', src: 'spike/setup-split', dist: 'spike/setup-split/dist' }
];
// TypeScript 7 starts every script file with "use strict"; (it has no option to leave it out), and the code runs in strict
// mode as written. A file-level directive does not change how the global functions are found.

function walk(directory: string): string[] {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const absolutePath = path.join(directory, entry.name);
    return entry.isDirectory() ? walk(absolutePath) : [absolutePath];
  });
}

/** Compiles a browser-script tsconfig into a temporary folder; returns name (without .js) -> checked script. */
function compileScripts(config: string): Map<string, string> {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'client-build-'));
  try {
    execFileSync(process.execPath, [tsc, '-p', path.join(root, config), '--outDir', out], { stdio: 'inherit' });
    return new Map(fs.readdirSync(out).filter((name) => name.endsWith('.js')).map((name) => {
      const script = fs.readFileSync(path.join(out, name), 'utf8');
      new vm.Script(script, { filename: name });
      return [name.replace(/\.js$/, ''), script];
    }));
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
}

const wrap = (script: string) => '<script>\n' + script + '</script>\n';
let count = 0;
for (const project of PROJECTS) {
  const src = path.join(root, project.src);
  const dist = path.join(root, project.dist);
  fs.rmSync(dist, { recursive: true, force: true });
  execFileSync(process.execPath, [tsc, '-p', path.join(root, project.config)], { stdio: 'inherit' });
  for (const file of walk(dist).filter((name) => name.endsWith('.js'))) {
    new vm.Script(fs.readFileSync(file, 'utf8'), { filename: file });
    count += 1;
  }
  // src/client holds the browser scripts and their tsconfig.json (built below, not copied); tsconfig.json and dist/
  // of the spike are not part of its Apps Script project.
  const skip = (relative: string) => relative.startsWith('client' + path.sep) || relative === 'tsconfig.json' || relative.startsWith('dist' + path.sep);
  for (const file of walk(src).filter((name) => /\.(html|json)$/.test(name) && !skip(path.relative(src, name)))) {
    const target = path.join(dist, path.relative(src, file));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(file, target);
    count += 1;
  }
  JSON.parse(fs.readFileSync(path.join(dist, 'appsscript.json'), 'utf8'));
}

for (const [name, script] of compileScripts('src/client/tsconfig.json')) {
  fs.writeFileSync(path.join(root, 'dist', 'ui', name + '.html'), wrap(script));
  count += 1;
}
const chartjs = fs.readFileSync(path.join(root, 'node_modules', 'chart.js', 'dist', 'chart.umd.js'), 'utf8');
fs.writeFileSync(path.join(root, 'dist', 'ui', 'chartjs.html'), wrap(chartjs));
count += 1;

const launcherSrc = path.join(root, 'docs', 'launcher');
const launcherDist = path.join(launcherSrc, 'dist');
fs.rmSync(launcherDist, { recursive: true, force: true });
const launcherScripts = compileScripts('docs/launcher/tsconfig.json');
const used = new Set<string>();
const page = fs.readFileSync(path.join(launcherSrc, 'index.html'), 'utf8').replace(/^<!-- script: ([a-z-]+) -->\n/gm, (line, name: string) => {
  const script = launcherScripts.get(name);
  if (script === undefined) throw new Error(`docs/launcher/index.html names ${name}.ts, which does not exist`);
  used.add(name);
  return wrap(script);
});
const unused = [...launcherScripts.keys()].filter((name) => !used.has(name));
if (unused.length) throw new Error(`docs/launcher/index.html does not include ${unused.join(', ')}`);
fs.mkdirSync(launcherDist, { recursive: true });
fs.writeFileSync(path.join(launcherDist, 'index.html'), page);
fs.copyFileSync(path.join(launcherSrc, 'apple-touch-icon-180.png'), path.join(launcherDist, 'apple-touch-icon-180.png'));
count += 2;

console.log(`build wrote ${count} files to dist/, spike/setup-split/dist/ and docs/launcher/dist/`);
