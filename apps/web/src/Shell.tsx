import type { Locale } from '@coderog/contracts';
import { type CSSProperties, type ReactNode, Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router';
import { readableTextOn } from './color';
import { LanguagePicker } from './components/LanguagePicker';
import { buttonStyle, Loading, Page } from './components/ui';
import type { TextKey } from './i18n';
import { useApp, useSession } from './session';

const SOURCE_URL = 'https://github.com/coderog-software/lms';

/** A page behind the sign-in. The server is what protects the data; this only hides screens. */
export interface PrivatePage {
  path: string;
  /** Pages with a label are in the menu. */
  label?: TextKey | undefined;
  allowed: boolean;
  Screen: React.LazyExoticComponent<() => ReactNode>;
}

/** The frame around every screen, for organizations and for the platform. */
export function Shell({
  color,
  logoUrl,
  locales,
  signInLabel,
  pages,
  children,
}: {
  color: string;
  logoUrl: string | null;
  locales: Locale[];
  signInLabel: TextKey;
  pages: PrivatePage[];
  /** Routes that anyone can open. */
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const { name } = useApp();
  const { session, signOut } = useSession();
  const navigate = useNavigate();
  const leave = async () => {
    // To the first page, so the next person to sign in does not land where this one was.
    await navigate('/');
    await signOut();
  };
  const brand = { '--brand': color, '--brand-text': readableTextOn(color) } as CSSProperties;

  return (
    <div style={brand} className="flex min-h-dvh flex-col bg-slate-50 text-slate-900">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:m-2 focus:rounded focus:bg-white focus:p-2"
      >
        {t('skipToContent')}
      </a>
      <header className="print:hidden bg-(--brand) text-(--brand-text)">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-4">
          <Link to="/" className="flex min-w-0 items-center gap-3">
            {logoUrl && (
              <img src={logoUrl} alt="" className="size-10 rounded bg-white object-contain" />
            )}
            <span className="min-w-0 text-lg font-semibold break-words">{name}</span>
          </Link>
          <div className="flex flex-wrap items-center gap-3">
            {locales.length > 1 && <LanguagePicker locales={locales} />}
            {session && (
              <button type="button" className={buttonStyle('plain')} onClick={() => void leave()}>
                {t('signOut')}
              </button>
            )}
            {session === null && (
              <Link to="/login" className={buttonStyle('plain')}>
                {t(signInLabel)}
              </Link>
            )}
          </div>
        </div>
      </header>
      {session && <Menu pages={pages} />}
      <main id="main" className="mx-auto w-full max-w-5xl flex-1 px-4 py-8">
        <Suspense fallback={<Loading />}>
          <Routes>
            {children}
            {pages.map(({ path, allowed, Screen }) => (
              <Route
                key={path}
                path={path}
                element={
                  <Private allowed={allowed}>
                    <Screen />
                  </Private>
                }
              />
            ))}
            <Route path="*" element={<NotFound />} />
          </Routes>
        </Suspense>
      </main>
      <footer className="print:hidden border-t border-slate-200 px-4 py-6 text-center text-sm text-slate-600">
        {t('poweredBy')}{' '}
        <a href={SOURCE_URL} className="underline">
          {t('sourceCode')}
        </a>
      </footer>
    </div>
  );
}

function Menu({ pages }: { pages: PrivatePage[] }) {
  const { t } = useTranslation();
  return (
    <nav aria-label={t('menu')} className="border-b border-slate-200 bg-white print:hidden">
      <ul className="mx-auto flex max-w-5xl flex-wrap gap-x-2 px-2">
        {pages
          .filter(({ label, allowed }) => label && allowed)
          .map(({ path, label }) => (
            <li key={path}>
              <NavLink
                to={path}
                className="inline-flex min-h-11 items-center border-b-4 border-transparent px-2 aria-[current=page]:border-(--brand) aria-[current=page]:font-semibold"
              >
                {t(label!)}
              </NavLink>
            </li>
          ))}
      </ul>
    </nav>
  );
}

function Private({ allowed, children }: { allowed: boolean; children: ReactNode }) {
  const { session } = useSession();
  const { pathname, search } = useLocation();
  if (session === undefined) return <Loading />;
  if (session === null) return <Navigate to="/login" replace state={{ from: pathname + search }} />;
  if (session.twoFactorSetupRequired && pathname !== '/account') {
    return <Navigate to="/account" replace />;
  }
  return allowed ? children : <NotFound />;
}

function NotFound() {
  const { t } = useTranslation();
  return (
    <Page title={t('pageNotFound')}>
      <p className="mt-4">
        <Link to="/" className="underline">
          {t('goHome')}
        </Link>
      </p>
    </Page>
  );
}
