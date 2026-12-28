import type { Site } from '@coderog/contracts';
import { useTranslation } from 'react-i18next';
import { Branches } from './components/Branches';
import { LanguagePicker } from './components/LanguagePicker';
import { readableTextOn } from './color';

const SOURCE_URL = 'https://github.com/coderog-software/lms';

export function App({ site }: { site: Site }) {
  const { t } = useTranslation();
  const { primaryColor, logoUrl } = site.branding;

  return (
    <div className="flex min-h-dvh flex-col bg-slate-50 text-slate-900">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:m-2 focus:rounded focus:bg-white focus:p-2"
      >
        {t('skipToContent')}
      </a>
      <header style={{ backgroundColor: primaryColor, color: readableTextOn(primaryColor) }}>
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-3 px-4 py-4">
          <div className="flex min-w-0 items-center gap-3">
            {logoUrl && <img src={logoUrl} alt="" className="size-10 rounded" />}
            <span className="text-lg font-semibold break-words">{site.name}</span>
          </div>
          {site.enabledLocales.length > 1 && <LanguagePicker locales={site.enabledLocales} />}
        </div>
      </header>

      <main id="main" className="mx-auto w-full max-w-4xl flex-1 px-4 py-10">
        <h1 className="text-3xl font-bold text-balance">{t('welcome', { name: site.name })}</h1>
        <p className="mt-3 max-w-prose text-slate-700">{t('comingSoon')}</p>
        {site.type !== 'individual_tutor' && <Branches />}
      </main>

      <footer className="border-t border-slate-200 px-4 py-6 text-center text-sm text-slate-600">
        {t('poweredBy')}{' '}
        <a href={SOURCE_URL} className="underline">
          {t('sourceCode')}
        </a>
      </footer>
    </div>
  );
}
