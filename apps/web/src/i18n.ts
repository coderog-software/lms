import { LOCALES, type Locale } from '@coderog/contracts';
import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import type en from './locales/en.json';

declare module 'i18next' {
  interface CustomTypeOptions {
    resources: { translation: typeof en };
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
