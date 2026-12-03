// npm postinstall: puts Playwright's Chromium inside node_modules (PLAYWRIGHT_BROWSERS_PATH=0, the path the tests use;
// tests/helpers/playwright-browsers.ts). npm ci deletes node_modules and the browser with it, so it is installed again
// after every npm ci / npm install. The variable is set here so the same command works on Windows and on Linux.
// On CI (GitHub Actions, Linux) the system libraries Chromium needs are installed too (--with-deps).
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const cli = path.join(root, 'node_modules', 'playwright', 'cli.js');
const args = ['install', 'chromium'];
if (process.env.CI && process.platform === 'linux') args.push('--with-deps');

execFileSync(process.execPath, [cli, ...args], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: '0' }
});
