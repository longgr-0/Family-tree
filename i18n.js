export const DEFAULT_LANGUAGE = 'en';
export const STORAGE_KEY = 'family-tree-lang';

export const SUPPORTED_LANGUAGES = [
  { code: 'en', label: 'English', dir: 'ltr' },
  { code: 'vi', label: 'Tiếng Việt', dir: 'ltr' },
];

const cache = new Map();
const listeners = new Set();

let currentLanguage = DEFAULT_LANGUAGE;
let fallbackMessages = {};
let currentMessages = {};

function findSupportedLanguage(candidate) {
  if (!candidate) return null;
  const normalized = String(candidate).trim().toLowerCase();
  const exact = SUPPORTED_LANGUAGES.find(
    lang => lang.code.toLowerCase() === normalized
  );
  if (exact) return exact.code;
  const base = normalized.split(/[-_]/)[0];
  const byBase = SUPPORTED_LANGUAGES.find(
    lang => lang.code.toLowerCase() === base
  );
  return byBase ? byBase.code : null;
}

function getStoredLanguage() {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function saveLanguage(code) {
  try {
    localStorage.setItem(STORAGE_KEY, code);
  } catch {
    // Ignore storage quota or privacy-mode errors.
  }
}

function detectInitialLanguage() {
  const params = new URLSearchParams(window.location.search);
  const fromUrl = findSupportedLanguage(params.get('lang'));
  if (fromUrl) return fromUrl;

  const fromStorage = findSupportedLanguage(getStoredLanguage());
  if (fromStorage) return fromStorage;

  const browserLangs = navigator.languages?.length
    ? navigator.languages
    : [navigator.language];
  for (const lang of browserLangs) {
    const match = findSupportedLanguage(lang);
    if (match) return match;
  }

  return DEFAULT_LANGUAGE;
}

async function loadMessages(code) {
  if (cache.has(code)) return cache.get(code);

  const response = await fetch(`./locales/${encodeURIComponent(code)}.json`);
  if (!response.ok) {
    throw new Error(`Could not load locale "${code}" (HTTP ${response.status})`);
  }
  const messages = await response.json();
  cache.set(code, messages);
  return messages;
}

function resolveKey(dictionary, key) {
  return key.split('.').reduce((value, part) => {
    if (value && typeof value === 'object' && part in value) {
      return value[part];
    }
    return undefined;
  }, dictionary);
}

export function getLanguage() {
  return currentLanguage;
}

export function getLanguageMeta(code = currentLanguage) {
  return (
    SUPPORTED_LANGUAGES.find(lang => lang.code === code) ||
    SUPPORTED_LANGUAGES[0]
  );
}

export function t(key, params = {}) {
  const template =
    resolveKey(currentMessages, key) ??
    resolveKey(fallbackMessages, key) ??
    key;

  if (typeof template !== 'string') return key;

  return template.replace(/\{(\w+)\}/g, (_, name) =>
    Object.prototype.hasOwnProperty.call(params, name)
      ? String(params[name])
      : `{${name}}`
  );
}

export function applyTranslations(root = document) {
  const meta = getLanguageMeta(currentLanguage);
  document.documentElement.lang = meta.code;
  document.documentElement.dir = meta.dir || 'ltr';

  if (resolveKey(currentMessages, 'meta.title') ?? resolveKey(fallbackMessages, 'meta.title')) {
    document.title = t('meta.title');
  }

  root.querySelectorAll('[data-i18n]').forEach(el => {
    el.textContent = t(el.dataset.i18n);
  });

  root.querySelectorAll('[data-i18n-placeholder]').forEach(el => {
    el.setAttribute('placeholder', t(el.dataset.i18nPlaceholder));
  });

  root.querySelectorAll('[data-i18n-aria-label]').forEach(el => {
    el.setAttribute('aria-label', t(el.dataset.i18nAriaLabel));
  });

  root.querySelectorAll('[data-i18n-title]').forEach(el => {
    el.setAttribute('title', t(el.dataset.i18nTitle));
  });
}

export function onLanguageChange(callback) {
  listeners.add(callback);
  return () => listeners.delete(callback);
}

function updateUrlParamIfPresent(code) {
  const url = new URL(window.location.href);
  if (!url.searchParams.has('lang')) return;
  url.searchParams.set('lang', code);
  window.history.replaceState(null, '', url);
}

export async function setLanguage(code, { persist = true } = {}) {
  const target = findSupportedLanguage(code) || DEFAULT_LANGUAGE;

  try {
    currentMessages =
      target === DEFAULT_LANGUAGE
        ? fallbackMessages
        : await loadMessages(target);
    currentLanguage = target;
  } catch (error) {
    console.error(error);
    currentLanguage = DEFAULT_LANGUAGE;
    currentMessages = fallbackMessages;
  }

  if (persist) {
    saveLanguage(currentLanguage);
    updateUrlParamIfPresent(currentLanguage);
  }

  applyTranslations();
  listeners.forEach(callback => callback(currentLanguage));
  return currentLanguage;
}

export async function initI18n() {
  try {
    fallbackMessages = await loadMessages(DEFAULT_LANGUAGE);
  } catch (error) {
    console.error(error);
    fallbackMessages = {};
  }

  const initial = detectInitialLanguage();
  return setLanguage(initial, { persist: false });
}

export function mountLanguageSwitcher(selectEl) {
  if (!selectEl) return;

  const wrapper = selectEl.closest('.lang-switch');
  if (SUPPORTED_LANGUAGES.length <= 1) {
    if (wrapper) wrapper.hidden = true;
    else selectEl.hidden = true;
    return;
  }

  selectEl.replaceChildren(
    ...SUPPORTED_LANGUAGES.map(lang => {
      const option = document.createElement('option');
      option.value = lang.code;
      option.textContent = lang.label;
      return option;
    })
  );

  selectEl.value = currentLanguage;
  selectEl.addEventListener('change', () => {
    setLanguage(selectEl.value);
  });

  onLanguageChange(code => {
    if (selectEl.value !== code) {
      selectEl.value = code;
    }
  });
}
