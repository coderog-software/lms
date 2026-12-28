import type { Permission, Site } from '@coderog/contracts';
import { type CSSProperties, lazy, type ReactNode, Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import { BrowserRouter, Link, Navigate, NavLink, Route, Routes, useLocation } from 'react-router';
import { readableTextOn } from './color';
import { LanguagePicker } from './components/LanguagePicker';
import { buttonStyle, Loading, Page } from './components/ui';
import type { TextKey } from './i18n';
import { Home } from './pages/Home';
import { Login } from './pages/Login';
import { ForgotPassword, SetPassword } from './pages/Password';
import { SessionProvider, SiteProvider, useCan, useSession, useSite } from './session';

const SOURCE_URL = 'https://github.com/coderog-software/lms';

/** Visitors never download these. `needs` hides a page; the server is what protects the data. */
const PRIVATE_PAGES: {
  path: string;
  label?: TextKey;
  needs?: Permission;
  Screen: React.LazyExoticComponent<() => ReactNode>;
}[] = [
  {
    path: '/people',
    label: 'people',
    needs: 'users.read',
    Screen: lazy(() => import('./pages/People')),
  },
  { path: '/people/new', needs: 'users.manage', Screen: lazy(() => import('./pages/NewPerson')) },
  { path: '/people/:id', needs: 'users.read', Screen: lazy(() => import('./pages/Person')) },
  {
    path: '/roles',
    label: 'roles',
    needs: 'roles.read',
    Screen: lazy(() => import('./pages/Roles')),
  },
  { path: '/roles/new', needs: 'roles.manage', Screen: lazy(() => import('./pages/RoleEditor')) },
  { path: '/roles/:id', needs: 'roles.manage', Screen: lazy(() => import('./pages/RoleEditor')) },
  {
    path: '/activity',
    label: 'activity',
    needs: 'audit.read',
    Screen: lazy(() => import('./pages/Activity')),
  },
  {
    path: '/security',
    label: 'security',
    needs: 'security.manage',
    Screen: lazy(() => import('./pages/Security')),
  },
  { path: '/account', label: 'account', Screen: lazy(() => import('./pages/Account')) },
];

export function App({ site }: { site: Site }) {
  return (
    <SiteProvider value={site}>
      <SessionProvider>
        <BrowserRouter>
          <Layout />
        </BrowserRouter>
      </SessionProvider>
    </SiteProvider>
  );
}

function Layout() {
  const { t } = useTranslation();
  const site = useSite();
  const { session, signOut } = useSession();
  const { primaryColor, logoUrl } = site.branding;
  const brand = {
    '--brand': primaryColor,
    '--brand-text': readableTextOn(primaryColor),
  } as CSSProperties;

  return (
    <div style={brand} className="flex min-h-dvh flex-col bg-slate-50 text-slate-900">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:m-2 focus:rounded focus:bg-white focus:p-2"
      >
        {t('skipToContent')}
      </a>
      <header className="bg-(--brand) text-(--brand-text)">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-4">
          <Link to="/" className="flex min-w-0 items-center gap-3">
            {logoUrl && <img src={logoUrl} alt="" className="size-10 rounded" />}
            <span className="text-lg font-semibold break-words">{site.name}</span>
          </Link>
          <div className="flex flex-wrap items-center gap-3">
            {site.enabledLocales.length > 1 && <LanguagePicker locales={site.enabledLocales} />}
            {session && (
              <button type="button" className={buttonStyle('plain')} onClick={() => void signOut()}>
                {t('signOut')}
              </button>
            )}
            {session === null && (
              <Link to="/login" className={buttonStyle('plain')}>
                {t('signIn')}
              </Link>
            )}
          </div>
        </div>
      </header>
      {session && <Menu />}
      <main id="main" className="mx-auto w-full max-w-5xl flex-1 px-4 py-8">
        <Suspense fallback={<Loading />}>
          <Routes>
            <Route path="/" element={session === undefined ? <Loading /> : <Home />} />
            <Route path="/login" element={<Login />} />
            <Route path="/forgot-password" element={<ForgotPassword />} />
            <Route path="/set-password" element={<SetPassword />} />
            {PRIVATE_PAGES.map(({ path, needs, Screen }) => (
              <Route
                key={path}
                path={path}
                element={
                  <Private needs={needs}>
                    <Screen />
                  </Private>
                }
              />
            ))}
            <Route path="*" element={<NotFound />} />
          </Routes>
        </Suspense>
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

function Menu() {
  const { t } = useTranslation();
  const can = useCan();
  return (
    <nav aria-label={t('menu')} className="border-b border-slate-200 bg-white">
      <ul className="mx-auto flex max-w-5xl flex-wrap gap-x-2 px-2">
        {PRIVATE_PAGES.filter(({ label, needs }) => label && (!needs || can(needs))).map(
          ({ path, label }) => (
            <li key={path}>
              <NavLink
                to={path}
                className="inline-flex min-h-11 items-center border-b-4 border-transparent px-2 aria-[current=page]:border-(--brand) aria-[current=page]:font-semibold"
              >
                {t(label!)}
              </NavLink>
            </li>
          ),
        )}
      </ul>
    </nav>
  );
}

function Private({ needs, children }: { needs: Permission | undefined; children: ReactNode }) {
  const { session } = useSession();
  const can = useCan();
  const { pathname, search } = useLocation();
  if (session === undefined) return <Loading />;
  if (session === null) return <Navigate to="/login" replace state={{ from: pathname + search }} />;
  if (session.twoFactorSetupRequired && pathname !== '/account') {
    return <Navigate to="/account" replace />;
  }
  return needs && !can(needs) ? <NotFound /> : children;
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
