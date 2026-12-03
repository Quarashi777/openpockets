// UI translation (docs/23). The language is the app-wide settings.language from getBootstrap;
// Thai until it has loaded (the default while the screens are moved to the dictionaries).
var I18N_LANGUAGES: string[] = ['en', 'th', 'ja'];
var I18N_DEFAULT_LANGUAGE: string = 'th';
var i18nLanguage: string = I18N_DEFAULT_LANGUAGE;

function i18nDictionary(language: string): I18nDictionary {
  const dictionaries: Record<string, I18nDictionary> = { en: typeof I18N_EN !== 'undefined' ? I18N_EN : {}, th: typeof I18N_TH !== 'undefined' ? I18N_TH : {}, ja: typeof I18N_JA !== 'undefined' ? I18N_JA : {} };
  return dictionaries[language] || {};
}

// A missing key falls back to English, then to the key itself (tests catch keys shown as is).
function t(key: string, params?: Record<string, unknown>): string {
  const has = function (object: object, name: string) { return Object.prototype.hasOwnProperty.call(object, name); };
  const own = i18nDictionary(i18nLanguage);
  const english = i18nDictionary('en');
  const text = has(own, key) ? own[key] : has(english, key) ? english[key] : key;
  return String(text).replace(/\{([A-Za-z0-9_]+)\}/g, function (match, name) { return params && has(params, name) ? String(params[name]) : match; });
}

// data-i18n="key" sets the text; data-i18n-attr="aria-label:key;title:key" sets attributes.
// All new values are worked out first; if any step throws, what was already changed is put back.
function applyI18n(root: ParentNode): void {
  const changes: I18nChange[] = [];
  root.querySelectorAll('[data-i18n]').forEach(function (element) { changes.push({ element: element, value: t(element.getAttribute('data-i18n')!) }); });
  root.querySelectorAll('[data-i18n-attr]').forEach(function (element) {
    element.getAttribute('data-i18n-attr')!.split(';').forEach(function (pair) {
      const index = pair.indexOf(':');
      if (index > 0) changes.push({ element: element, name: pair.slice(0, index).trim(), value: t(pair.slice(index + 1).trim()) });
    });
  });
  const done: I18nChange[] = [];
  try {
    changes.forEach(function (change) {
      if (change.name) { change.old = change.element.getAttribute(change.name); change.element.setAttribute(change.name, change.value); }
      else { change.old = change.element.textContent; change.element.textContent = change.value; }
      done.push(change);
    });
  } catch (error) {
    done.reverse().forEach(function (change) {
      if (!change.name) change.element.textContent = change.old as string | null;
      else if (change.old === null) change.element.removeAttribute(change.name);
      else change.element.setAttribute(change.name, change.old!);
    });
    throw error;
  }
}

// A failed replacement is logged and leaves the page and the language as they were, so startup goes on.
function setLanguage(language: string): void {
  const previous = i18nLanguage;
  const previousLang = document.documentElement.lang;
  i18nLanguage = I18N_LANGUAGES.indexOf(language) >= 0 ? language : I18N_DEFAULT_LANGUAGE;
  try {
    document.documentElement.lang = i18nLanguage;
    applyI18n(document);
  } catch (error) {
    i18nLanguage = previous;
    document.documentElement.lang = previousLang;
    console.error('setLanguage failed', error);
  }
}

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', function () { setLanguage(i18nLanguage); });
}
