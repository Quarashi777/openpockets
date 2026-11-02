const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const mode = process.argv[2];
const projectRoot = path.resolve(__dirname, '..');
const srcRoot = path.join(projectRoot, 'src');

if (!['lint', 'build'].includes(mode)) {
  throw new Error('Expected lint or build mode');
}

function walk(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const absolutePath = path.join(directory, entry.name);
    return entry.isDirectory() ? walk(absolutePath) : [absolutePath];
  });
}

const files = walk(srcRoot);
const manifestPath = path.join(srcRoot, 'appsscript.json');
JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

for (const file of files.filter((candidate) => candidate.endsWith('.gs'))) {
  new vm.Script(fs.readFileSync(file, 'utf8'), { filename: file });
}

if (mode === 'lint') {
  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    if (/\r/.test(content) || /[ \t]+$/m.test(content)) {
      throw new Error(`Formatting violation: ${path.relative(projectRoot, file)}`);
    }
  }
  // Hard-coded Thai or Japanese text outside the dictionaries and the seed data (docs/23). Warning only until stage 8.
  const literal = /(['"`])(?:(?!\1)[^\\\n]|\\.)*[฀-๿぀-ヿ一-鿿](?:(?!\1)[^\\\n]|\\.)*\1|>[^<>\n]*[฀-๿぀-ヿ一-鿿][^<>\n]*</g;
  const excluded = /[\\/](?:ui[\\/]i18n[^\\/]*|ui[\\/]chartjs|Config)\.(?:html|gs)$/;
  const warnings = files.filter((file) => /\.(?:gs|html)$/.test(file) && !excluded.test(file))
    .map((file) => [path.relative(projectRoot, file), (fs.readFileSync(file, 'utf8').match(literal) || []).length])
    .filter(([, count]) => count > 0);
  if (warnings.length) {
    console.warn(`warning: hard-coded UI text in ${warnings.length} files (${warnings.reduce((sum, [, count]) => sum + count, 0)} strings)`);
    warnings.forEach(([file, count]) => console.warn(`  ${file}: ${count}`));
  }
}

console.log(`${mode} verified ${files.length} source files`);
