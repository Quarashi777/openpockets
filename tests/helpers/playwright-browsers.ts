// Playwright reads PLAYWRIGHT_BROWSERS_PATH when it loads; '0' selects the browsers installed inside node_modules, as in
// CI. An ES module runs its imports before its own code, so a test imports this module before it imports playwright.
process.env.PLAYWRIGHT_BROWSERS_PATH = '0';
