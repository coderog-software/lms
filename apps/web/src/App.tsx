import { isStaff, type Permission, type Site } from '@coderog/contracts';
import { lazy } from 'react';
import { BrowserRouter, Route } from 'react-router';
import { Loading } from './components/ui';
import { Home } from './pages/Home';
import { Login } from './pages/Login';
import { ForgotPassword, SetPassword } from './pages/Password';
import { SessionProvider, SiteProvider, useCan, useMember, useSession, useSite } from './session';
import { type PrivatePage, Shell } from './Shell';

/** Visitors never download these. */
const PAGES: (Omit<PrivatePage, 'allowed'> & { needs?: Permission | 'staff' })[] = [
  { path: '/timetable', label: 'timetable', Screen: lazy(() => import('./pages/Timetable')) },
  { path: '/tasks', label: 'tasks', Screen: lazy(() => import('./pages/Tasks')) },
  {
    path: '/announcements',
    label: 'announcements',
    Screen: lazy(() => import('./pages/Announcements')),
  },
  {
    path: '/classes',
    label: 'classes',
    needs: 'staff',
    Screen: lazy(() => import('./pages/Classes')),
  },
  { path: '/classes/:id', needs: 'staff', Screen: lazy(() => import('./pages/Class')) },
  { path: '/sessions/:id', needs: 'staff', Screen: lazy(() => import('./pages/Session')) },
  {
    path: '/courses',
    label: 'courses',
    needs: 'staff',
    Screen: lazy(() => import('./pages/Courses')),
  },
  {
    path: '/courses/new',
    needs: 'courses.create',
    Screen: lazy(() => import('./pages/NewCourse')),
  },
  { path: '/courses/:id', needs: 'staff', Screen: lazy(() => import('./pages/Course')) },
  {
    path: '/courses/:id/classes/new',
    needs: 'staff',
    Screen: lazy(() => import('./pages/NewClass')),
  },
  {
    path: '/courses/:id/questions',
    needs: 'staff',
    Screen: lazy(() => import('./pages/QuestionBank')),
  },
  { path: '/courses/:id/grades', needs: 'staff', Screen: lazy(() => import('./pages/Grades')) },
  { path: '/assessments/:id', needs: 'staff', Screen: lazy(() => import('./pages/Assessment')) },
  {
    path: '/assessments/:id/results',
    needs: 'staff',
    Screen: lazy(() => import('./pages/Results')),
  },
  { path: '/submissions/:id', needs: 'staff', Screen: lazy(() => import('./pages/Marking')) },
  { path: '/tasks/:id', Screen: lazy(() => import('./pages/Task')) },
  { path: '/work/:id', Screen: lazy(() => import('./pages/Work')) },
  { path: '/lessons/:id', needs: 'staff', Screen: lazy(() => import('./pages/LessonEditor')) },
  { path: '/learn/:id', Screen: lazy(() => import('./pages/LearnCourse')) },
  { path: '/learn/lessons/:id', Screen: lazy(() => import('./pages/LearnLesson')) },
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
    path: '/branches',
    label: 'places',
    needs: 'branches.manage',
    Screen: lazy(() => import('./pages/Places')),
  },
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
  {
    path: '/settings',
    label: 'settings',
    needs: 'organization.manage',
    Screen: lazy(() => import('./pages/Settings')),
  },
  { path: '/account', label: 'account', Screen: lazy(() => import('./pages/Account')) },
];

export function App({ site }: { site: Site }) {
  return (
    <SiteProvider initial={site}>
      <SessionProvider>
        <BrowserRouter>
          <Site />
        </BrowserRouter>
      </SessionProvider>
    </SiteProvider>
  );
}

function Site() {
  const { site } = useSite();
  const { session } = useSession();
  const can = useCan();
  const staff = isStaff(useMember()?.assignments ?? []);
  const pages = PAGES.map(({ needs, label, ...page }) => ({
    ...page,
    allowed: !needs || (needs === 'staff' ? staff : can(needs)),
    // A solo tutor has one branch and never needs to know about it.
    label: page.path === '/branches' && site.type === 'individual_tutor' ? undefined : label,
  }));
  return (
    <Shell
      color={site.branding.primaryColor}
      logoUrl={site.branding.logoUrl}
      locales={site.enabledLocales}
      signInLabel="signIn"
      pages={pages}
    >
      <Route path="/" element={session === undefined ? <Loading /> : <Home />} />
      <Route
        path="/login"
        element={<Login forgot={site.emailEnabled ? 'link' : 'forgotPasswordAsk'} />}
      />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/set-password" element={<SetPassword />} />
    </Shell>
  );
}
