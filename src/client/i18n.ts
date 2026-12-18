// UI translation (docs/23). The language is the app-wide settings.language from getBootstrap;
// Thai until it has loaded (the default while the screens are moved to the dictionaries).
var I18N_LANGUAGES: string[] = ['en', 'th', 'ja'];
var I18N_DEFAULT_LANGUAGE: string = 'th';
var i18nLanguage: string = I18N_DEFAULT_LANGUAGE;

// Business and category names: th shows name_th, en and ja show name_en (there is no Japanese
// column); an empty name falls back to the other one, so names the owner typed in one language still show.
function localName(nameTh: unknown, nameEn: unknown): string {
  const th = String(nameTh || ''); const en = String(nameEn || '');
  return i18nLanguage === 'th' ? (th || en) : (en || th);
}

// A category with no name in either language (not in the master, #96) shows the dictionary text.
function categoryName(nameTh: unknown, nameEn: unknown): string {
  return localName(nameTh, nameEn) || t('common.uncategorized');
}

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

if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('DOMContentLoaded', function () { setLanguage(i18nLanguage); });
}

// Month names come from the dictionaries (date.month.1 to 12), so Thai stays as before. monthIndex is 0 to 11.
function monthYearLabel(monthIndex: number, year: number | string): string {
  return t('date.monthYear', { month: t('date.month.' + (monthIndex + 1)), year: year });
}

// The server builds period labels in Thai ("มกราคม 2026", "ม.ค."); these give the same text in the app language.
function localizeMonthLabel(label: string): string {
  const match = /^(\S+) (\d{4})$/.exec(String(label || ''));
  const thai = i18nDictionary('th');
  for (let month = 1; match && month <= 12; month += 1) {
    if (thai['date.month.' + month] === match[1]) return monthYearLabel(month - 1, match[2]);
  }
  return label;
}

function localizeMonthShort(label: string): string {
  const thai = i18nDictionary('th');
  for (let month = 1; month <= 12; month += 1) {
    if (thai['date.monthShort.' + month] === label) return t('date.monthShort.' + month);
  }
  return label;
}

// Server messages are Thai text (the server does not know the app language). Each server.* entry of the Thai dictionary
// is matched against the message, {name} standing for any text, and the message is shown from the same key.
var serverMessagePatterns_: { key: string; pattern: RegExp; names: string[] }[] | null = null;
function translateServerMessage(message: string): string {
  if (i18nLanguage === 'th' || typeof message !== 'string' || !message) return message;
  if (!serverMessagePatterns_) {
    const thai = i18nDictionary('th');
    serverMessagePatterns_ = Object.keys(thai).filter(function (key) { return key.indexOf('server.') === 0; }).map(function (key) {
      const names: string[] = [];
      const source = thai[key].split(/(\{[A-Za-z0-9_]+\})/).map(function (part) {
        const name = /^\{([A-Za-z0-9_]+)\}$/.exec(part);
        if (name) { names.push(name[1]); return '(.+?)'; }
        return part.replace(/[.*+?^${}()|[\]\\]/g, function (character) { return '\\' + character; });
      }).join('');
      return { key: key, pattern: new RegExp("^" + source + "$"), names: names };
    });
  }
  for (const entry of serverMessagePatterns_) {
    const match = entry.pattern.exec(message);
    if (!match) continue;
    const params: Record<string, string> = {};
    entry.names.forEach(function (name, index) { params[name] = match[index + 1]; });
    return t(entry.key, params);
  }
  return message;
}
