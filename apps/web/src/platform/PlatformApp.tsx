import { LOCALES, type Locale, type PlatformSite } from '@coderog/contracts';
import { lazy } from 'react';
import { BrowserRouter, Route } from 'react-router';
import { setApiPrefix } from '../api';
import { Loading } from '../components/ui';
import { Login } from '../pages/Login';
import { SetPassword } from '../pages/Password';
import { AppProvider, SessionProvider, useAdmin, useSession } from '../session';
import { type PrivatePage, Shell } from '../Shell';
import { Confirm } from './Confirm';
import { Dashboard } from './Dashboard';
import { Landing } from './Landing';
import { PlatformProvider } from './platform-site';

setApiPrefix('/platform');

const PAGES: (Omit<PrivatePage, 'allowed'> & { superOnly?: boolean })[] = [
  {
    path: '/organizations',
    label: 'organizations',
    Screen: lazy(() => import('./Organizations')),
  },
  { path: '/organizations/new', Screen: lazy(() => import('./NewOrganization')) },
  { path: '/organizations/:id', Screen: lazy(() => import('./Organization')) },
  { path: '/plans', label: 'plans', superOnly: true, Screen: lazy(() => import('./Plans')) },
  {
    path: '/admins',
    label: 'admins',
    superOnly: true,
    Screen: lazy(() => import('./Admins')),
  },
  {
    path: '/activity',
    label: 'activity',
    superOnly: true,
    Screen: lazy(() => import('./PlatformActivity')),
  },
  {
    path: '/settings',
    label: 'settings',
    superOnly: true,
    Screen: lazy(() => import('./PlatformSettings')),
  },
  { path: '/account', label: 'account', Screen: lazy(() => import('../pages/Account')) },
];

/** The platform's own site: sign-up for new organizations, and administration. */
export function PlatformApp({ platform }: { platform: PlatformSite }) {
  return (
    <PlatformProvider value={platform}>
      <AppProvider value={{ kind: 'platform', name: platform.name }}>
        <SessionProvider>
          <BrowserRouter>
            <Platform />
          </BrowserRouter>
        </SessionProvider>
      </AppProvider>
    </PlatformProvider>
  );
}

function Platform() {
  const { session } = useSession();
  const admin = useAdmin();
  const pages = PAGES.map(({ superOnly, ...page }) => ({
    ...page,
    allowed: !superOnly || admin?.role === 'super_admin',
  }));
  return (
    <Shell
      color="#1d4ed8"
      logoUrl={null}
      locales={Object.keys(LOCALES) as Locale[]}
      signInLabel="administration"
      pages={pages}
    >
      <Route
        path="/"
        element={session === undefined ? <Loading /> : session ? <Dashboard /> : <Landing />}
      />
      <Route path="/confirm" element={<Confirm />} />
      <Route path="/login" element={<Login forgot="platformForgotPassword" />} />
      <Route path="/set-password" element={<SetPassword />} />
    </Shell>
  );
}
