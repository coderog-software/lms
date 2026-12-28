import { LOCALES, type Locale } from '@coderog/contracts';
import { useTranslation } from 'react-i18next';
import { switchLocale } from '../i18n';

export function LanguagePicker({ locales }: { locales: Locale[] }) {
  const { t, i18n } = useTranslation();
  return (
    <label className="flex items-center gap-2 text-sm">
      <span>{t('language')}</span>
      <select
        className="min-h-11 rounded border border-slate-400 bg-white px-3 text-base text-slate-900"
        value={i18n.language}
        onChange={(event) => void switchLocale(event.target.value as Locale)}
      >
        {locales.map((locale) => (
          <option key={locale} value={locale} lang={locale}>
            {LOCALES[locale].name}
          </option>
        ))}
      </select>
    </label>
  );
}
