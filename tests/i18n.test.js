const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { loadAppsScript } = require('./helpers/apps-script-env');
const { FakeSpreadsheet, createSpreadsheetApp } = require('./helpers/fake-spreadsheet');

const SRC = path.resolve(__dirname, '../src');
const UI = path.join(SRC, 'ui');
const LANGUAGES = { en: 'I18N_EN', th: 'I18N_TH', ja: 'I18N_JA' };

function scriptOf(file) { return fs.readFileSync(path.join(UI, file), 'utf8').replace(/^<script>\n/, '').replace(/<\/script>\n?$/, ''); }
function dictionary(language) { const context = {}; vm.runInNewContext(scriptOf('i18n-' + language + '.html'), context); return context[LANGUAGES[language]]; }
function params(text) { return (String(text).match(/\{[A-Za-z0-9_]+\}/g) || []).sort(); }

function translator(dictionaries) {
  const context = Object.assign({}, dictionaries);
  vm.runInNewContext(scriptOf('i18n.html'), context);
  return context;
}

// Every t('key'), t("key"), t(`key`), data-i18n="key" and data-i18n-attr="attr:key" in the UI, dictionaries excluded.
// A template key with interpolation, such as t(`a.${x}`), cannot be checked here (docs/23).
function usedKeys() {
  const keys = new Set();
  for (const file of fs.readdirSync(UI).filter((name) => name.endsWith('.html') && !/^i18n/.test(name) && name !== 'chartjs.html')) {
    const source = fs.readFileSync(path.join(UI, file), 'utf8');
    for (const match of source.matchAll(/\bt\((['"])([^'"\n]+)\1/g)) keys.add(match[2]);
    for (const match of source.matchAll(/\bt\(`([^`$\n]+)`/g)) keys.add(match[1]);
    for (const match of source.matchAll(/data-i18n="([^"]+)"/g)) keys.add(match[1]);
    for (const match of source.matchAll(/data-i18n-attr="([^"]+)"/g)) match[1].split(';').forEach((pair) => keys.add(pair.slice(pair.indexOf(':') + 1).trim()));
  }
  return keys;
}

test('the three dictionaries have the same keys', () => {
  const english = Object.keys(dictionary('en')).sort();
  assert.ok(english.length > 0);
  for (const language of ['th', 'ja']) assert.deepEqual(Object.keys(dictionary(language)).sort(), english, language);
});

test('each key uses the same {name} variables in every language', () => {
  const english = dictionary('en');
  for (const language of ['th', 'ja']) {
    const other = dictionary(language);
    for (const key of Object.keys(english)) assert.deepEqual(params(other[key]), params(english[key]), language + ' ' + key);
  }
});

test('every key used by the screens is in the dictionary, and unused keys are reported', (t) => {
  const english = dictionary('en');
  const used = usedKeys();
  // No screen uses a key until stage 2: the header name is fixed text (OpenPockets), so app.title is reported as unused.
  for (const key of used) assert.ok(Object.prototype.hasOwnProperty.call(english, key), 'missing key ' + key);
  const unused = Object.keys(english).filter((key) => !used.has(key));
  if (unused.length) t.diagnostic('unused keys: ' + unused.join(', '));
});

test('every Japanese key has a review record', () => {
  const review = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../docs/i18n-review.json'), 'utf8'));
  assert.deepEqual(Object.keys(review.ja).sort(), Object.keys(dictionary('ja')).sort());
  for (const key of Object.keys(review.ja)) assert.equal(typeof review.ja[key].reviewed, 'boolean', key);
});

test('t() falls back to English, then to the key, and fills {name} variables', () => {
  const ui = translator({ I18N_EN: { greet: 'Hi {name}', only: 'English only' }, I18N_TH: { greet: 'สวัสดี {name}' }, I18N_JA: {} });
  assert.equal(ui.i18nLanguage, 'th');
  assert.equal(ui.t('greet', { name: 'A' }), 'สวัสดี A');
  assert.equal(ui.t('only'), 'English only');
  assert.equal(ui.t('no.such.key'), 'no.such.key');
  assert.equal(ui.t('greet'), 'สวัสดี {name}');
  assert.equal(ui.t('greet', { other: 1 }), 'สวัสดี {name}');
});

test('setLanguage sets <html lang> and replaces data-i18n text and attributes; unknown languages fall back to Thai', () => {
  const text = { textContent: 'old', getAttribute: () => 'title.key' };
  const attributes = {};
  const labelled = { getAttribute: () => 'aria-label:label.key; title:title.key', setAttribute: (name, value) => { attributes[name] = value; } };
  const documentElement = {};
  const ui = translator({
    I18N_EN: { 'title.key': 'Title', 'label.key': 'Label' }, I18N_TH: { 'title.key': 'หัวข้อ', 'label.key': 'ป้าย' }, I18N_JA: { 'title.key': '題名', 'label.key': 'ラベル' },
    document: { documentElement, addEventListener() {}, querySelectorAll: (selector) => (selector === '[data-i18n]' ? [text] : [labelled]) }
  });
  ui.setLanguage('ja');
  assert.equal(documentElement.lang, 'ja');
  assert.equal(text.textContent, '題名');
  assert.deepEqual(attributes, { 'aria-label': 'ラベル', title: '題名' });
  ui.setLanguage('xx');
  assert.equal(documentElement.lang, 'th');
  assert.equal(text.textContent, 'หัวข้อ');
});

test('the Thai dictionary keeps the current page text, so the page looks the same in Thai', () => {
  const index = fs.readFileSync(path.join(UI, 'index.html'), 'utf8');
  const thai = dictionary('th');
  for (const match of index.matchAll(/data-i18n="([^"]+)">([^<]*)</g)) assert.equal(thai[match[1]], match[2], match[1]);
});

function server() {
  const files = ['Config.gs', 'SheetRepo.gs', 'ApiResponse.gs', 'AuthService.gs', 'GeneralSettings.gs', 'DateService.gs', 'MasterService.gs', 'AiProviders.gs', 'AiProviderAnthropic.gs', 'AiProviderGemini.gs', 'AiProviderOpenAiCompat.gs'];
  const context = loadAppsScript(files.map((file) => path.join(SRC, file)), {
    SpreadsheetApp: createSpreadsheetApp(new FakeSpreadsheet()),
    Session: { getActiveUser: () => ({ getEmail: () => 'owner@example.com' }) },
    Utilities: { formatDate: () => '2026-11-02' },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => null }) }
  });
  context.initializeSheets_();
  return context;
}

test('the app-wide language reads as Thai by default and only accepts en, th and ja', () => {
  const context = server();
  for (const [settings, expected] of [[{}, 'th'], [{ language: 'en' }, 'en'], [{ language: ' ja ' }, 'ja'], [{ language: 'fr' }, 'th'], [{ language: 'EN' }, 'th']]) {
    assert.equal(context.appLanguageFrom_(settings), expected, JSON.stringify(settings));
  }
  assert.equal(context.getBootstrap().data.language, 'th');
});

test('the saved language is stored once in settings and returned by getBootstrap', () => {
  const context = server();
  context.saveAppLanguage_('ja');
  context.saveAppLanguage_('en');
  assert.deepEqual(context.readAll_('settings').filter((row) => row.key === 'language').map((row) => row.value), ['en']);
  assert.equal(context.getBootstrap().data.language, 'en');
  assert.throws(() => context.saveAppLanguage_('fr'), (error) => error.code === 'VALIDATION_ERROR');
});

test('saving does not trim the language, while reading does', () => {
  const context = server();
  assert.throws(() => context.saveAppLanguage_(' ja '), (error) => error.code === 'VALIDATION_ERROR');
  assert.equal(context.readAll_('settings').some((row) => row.key === 'language'), false);
  context.upsertSetting_('language', ' ja ');
  assert.equal(context.getBootstrap().data.language, 'ja');
});
