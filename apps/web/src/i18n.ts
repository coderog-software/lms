import { LOCALES, type Locale } from '@coderog/contracts';
import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import type en from './locales/en.json';

declare module 'i18next' {
  interface CustomTypeOptions {
    resources: { translation: typeof en };
    keySeparator: false;
    nsSeparator: false;
  }
}

/** Only the language in use is downloaded. */
const files = import.meta.glob<{ default: typeof en }>('./locales/*.json');

async function load(locale: Locale): Promise<void> {
  if (i18next.hasResourceBundle(locale, 'translation')) return;
  const file = files[`./locales/${locale}.json`];
  if (!file) throw new Error(`No translation file for ${locale}`);
  i18next.addResourceBundle(locale, 'translation', (await file()).default);
}

export async function startTranslation(locale: Locale): Promise<void> {
  await i18next.use(initReactI18next).init({
    lng: locale,
    resources: {},
    // Keys such as `error.invalid_login` are plain names, not nested objects.
    keySeparator: false,
    nsSeparator: false,
    interpolation: { escapeValue: false },
  });
  await load(locale);
  await i18next.changeLanguage(locale);
}

export async function switchLocale(locale: Locale): Promise<void> {
  await load(locale);
  await i18next.changeLanguage(locale);
  document.documentElement.lang = locale;
  document.documentElement.dir = LOCALES[locale].direction;
  const secure = location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `lang=${locale}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
}

export type TextKey = keyof typeof en;

/** Text for a value from the server, such as an error code. Falls back when there is none. */
export function textFor(group: string, value: string, fallback: TextKey): string {
  const key = `${group}.${value}`;
  // One key stands in for all: the compiler gives up on a list this long.
  return i18next.t((i18next.exists(key) ? key : fallback) as 'save');
}
