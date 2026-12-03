// lint: formatting check of the sources in src/ (LF only, no trailing spaces) and a warning for UI text written in the
// code instead of the dictionaries. Syntax and types are checked by tsc (npm run typecheck, npm run build).
import fs from 'node:fs';
import path from 'node:path';

const mode = process.argv[2];
const projectRoot = path.resolve(import.meta.dirname, '..');
const srcRoot = path.join(projectRoot, 'src');

if (mode !== 'lint') {
  throw new Error('Expected lint mode');
}

function walk(directory: string): string[] {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const absolutePath = path.join(directory, entry.name);
    return entry.isDirectory() ? walk(absolutePath) : [absolutePath];
  });
}

const files = walk(srcRoot);
const manifestPath = path.join(srcRoot, 'appsscript.json');
JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

for (const file of files) {
  const content = fs.readFileSync(file, 'utf8');
  if (/\r/.test(content) || /[ \t]+$/m.test(content)) {
    throw new Error(`Formatting violation: ${path.relative(projectRoot, file)}`);
  }
}

// Hard-coded Thai or Japanese text outside the dictionaries and the seed data (docs/23). Warning only until stage 8.
// The dictionaries are src/client/i18n*.ts; type declarations (.d.ts) hold no UI text.
const literal = /(['"`])(?:(?!\1)[^\\\n]|\\.)*[฀-๿぀-ヿ一-鿿](?:(?!\1)[^\\\n]|\\.)*\1|>[^<>\n]*[฀-๿぀-ヿ一-鿿][^<>\n]*</g;
const excluded = /[\\/](?:client[\\/]i18n[^\\/]*|Config)\.ts$|\.d\.ts$/;
const warnings = files.filter((file) => /\.(?:ts|html)$/.test(file) && !excluded.test(file))
  .map((file): [string, number] => [path.relative(projectRoot, file), (fs.readFileSync(file, 'utf8').match(literal) || []).length])
  .filter(([, count]) => count > 0);
if (warnings.length) {
  console.warn(`warning: hard-coded UI text in ${warnings.length} files (${warnings.reduce((sum, [, count]) => sum + count, 0)} strings)`);
  warnings.forEach(([file, count]) => console.warn(`  ${file}: ${count}`));
}

console.log(`${mode} verified ${files.length} source files`);
