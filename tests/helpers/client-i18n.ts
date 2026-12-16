import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

// The browser scripts call t() from ui/i18n.html, which index.html loads before them with the dictionaries. Tests that run
// one script on its own in a vm context load these first, so the screens show the Thai text as before.
const ui = path.resolve(import.meta.dirname, '..', '..', 'dist', 'ui');
const source = ['i18n-en', 'i18n-th', 'i18n-ja', 'i18n'].map((name) => fs.readFileSync(path.join(ui, name + '.html'), 'utf8').replace(/<\/?script>/g, '')).join('\n');

function loadClientI18n(context: vm.Context): void {
  vm.runInContext(source, context);
}

export { loadClientI18n };

// The same scripts as one <script> element, for pages that a test builds itself.
const clientI18nHtml = '<script>\n' + source + '\n</script>';

export { clientI18nHtml };
