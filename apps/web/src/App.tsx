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
const PAGES: (Omit<PrivatePage, 'allowed'> & { needs?: Permission | 'staff' | 'learner' })[] = [
  { path: '/timetable', label: 'timetable', Screen: lazy(() => import('./pages/Timetable')) },
  { path: '/tasks', label: 'tasks', Screen: lazy(() => import('./pages/Tasks')) },
  {
    path: '/progress',
    label: 'progress',
    needs: 'learner',
    Screen: lazy(() => import('./pages/Progress')),
  },
  { path: '/children/:id', needs: 'learner', Screen: lazy(() => import('./pages/Child')) },
  { path: '/report-cards/:id', needs: 'learner', Screen: lazy(() => import('./pages/ReportCard')) },
  { path: '/fees', label: 'fees', needs: 'learner', Screen: lazy(() => import('./pages/MyFees')) },
  { path: '/fees/pay', needs: 'learner', Screen: lazy(() => import('./pages/Pay')) },
  { path: '/fees/card', needs: 'learner', Screen: lazy(() => import('./pages/SaveCard')) },
  { path: '/fees/payments/:id', needs: 'learner', Screen: lazy(() => import('./pages/MyPayment')) },
  { path: '/fees/:id', needs: 'learner', Screen: lazy(() => import('./pages/MyInvoice')) },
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
  { path: '/comments', needs: 'staff', Screen: lazy(() => import('./pages/Comments')) },
  { path: '/assessments/:id', needs: 'staff', Screen: lazy(() => import('./pages/Assessment')) },
  {
    path: '/assessments/:id/results',
    needs: 'staff',
    Screen: lazy(() => import('./pages/Results')),
  },
  {
    path: '/assessments/:id/statistics',
    needs: 'staff',
    Screen: lazy(() => import('./pages/Statistics')),
  },
  {
    path: '/assessments/:id/questions/:questionId',
    needs: 'staff',
    Screen: lazy(() => import('./pages/Answers')),
  },
  { path: '/submissions/:id', needs: 'staff', Screen: lazy(() => import('./pages/Marking')) },
  { path: '/meetings/:id', Screen: lazy(() => import('./pages/MeetingProblem')) },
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
    path: '/finance',
    label: 'finance',
    needs: 'finance.read',
    Screen: lazy(() => import('./pages/finance/Overview')),
  },
  {
    path: '/finance/invoices',
    needs: 'finance.read',
    Screen: lazy(() => import('./pages/finance/Invoices')),
  },
  {
    path: '/finance/invoices/:id',
    needs: 'finance.read',
    Screen: lazy(() => import('./pages/finance/Invoice')),
  },
  {
    path: '/finance/payments',
    needs: 'finance.read',
    Screen: lazy(() => import('./pages/finance/Payments')),
  },
  {
    path: '/finance/payments/:id',
    needs: 'finance.read',
    Screen: lazy(() => import('./pages/finance/Payment')),
  },
  {
    path: '/finance/fees',
    needs: 'finance.read',
    Screen: lazy(() => import('./pages/finance/Fees')),
  },
  {
    path: '/finance/fees/new',
    needs: 'finance.manage',
    Screen: lazy(() => import('./pages/finance/NewFee')),
  },
  {
    path: '/finance/coupons',
    needs: 'finance.read',
    Screen: lazy(() => import('./pages/finance/Coupons')),
  },
  {
    path: '/finance/settings',
    needs: 'finance.settings',
    Screen: lazy(() => import('./pages/finance/Settings')),
  },
  {
    path: '/finance/students/:id',
    needs: 'finance.read',
    Screen: lazy(() => import('./pages/finance/Student')),
  },
  {
    path: '/finance/students/:id/invoices/new',
    needs: 'finance.manage',
    Screen: lazy(() => import('./pages/finance/NewInvoice')),
  },
  {
    path: '/reports',
    label: 'reports',
    needs: 'reports.read',
    Screen: lazy(() => import('./pages/reports/Overview')),
  },
  {
    path: '/reports/terms',
    needs: 'reports.manage',
    Screen: lazy(() => import('./pages/reports/Terms')),
  },
  {
    path: '/reports/terms/:id',
    needs: 'reports.manage',
    Screen: lazy(() => import('./pages/reports/Term')),
  },
  {
    path: '/reports/terms/:id/students/:studentId',
    needs: 'reports.manage',
    Screen: lazy(() => import('./pages/reports/TermStudent')),
  },
  {
    path: '/reports/settings',
    needs: 'reports.manage',
    Screen: lazy(() => import('./pages/reports/Settings')),
  },
  {
    path: '/messages',
    label: 'messages',
    needs: 'messages.manage',
    Screen: lazy(() => import('./pages/messages/Sent')),
  },
  {
    path: '/messages/texts',
    needs: 'messages.manage',
    Screen: lazy(() => import('./pages/messages/Texts')),
  },
  {
    path: '/messages/settings',
    needs: 'messages.manage',
    Screen: lazy(() => import('./pages/messages/Settings')),
  },
  {
    path: '/integrations',
    label: 'integrations',
    needs: 'integrations.manage',
    Screen: lazy(() => import('./pages/integrations/Services')),
  },
  {
    path: '/integrations/domains',
    needs: 'organization.manage',
    Screen: lazy(() => import('./pages/integrations/Domains')),
  },
  {
    path: '/integrations/keys',
    needs: 'integrations.manage',
    Screen: lazy(() => import('./pages/integrations/Keys')),
  },
  {
    path: '/integrations/webhooks',
    needs: 'integrations.manage',
    Screen: lazy(() => import('./pages/integrations/Webhooks')),
  },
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

const Certificate = lazy(() => import('./pages/Certificate'));
const CheckCertificate = lazy(async () => ({
  default: (await import('./pages/Certificate')).CheckCertificate,
}));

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
  const assignments = useMember()?.assignments ?? [];
  const staff = isStaff(assignments);
  const learner = assignments.some(({ preset }) => preset === 'student' || preset === 'parent');
  const pages = PAGES.map(({ needs, label, ...page }) => ({
    ...page,
    allowed: !needs || (needs === 'staff' ? staff : needs === 'learner' ? learner : can(needs)),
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
      <Route path="/certificates" element={<CheckCertificate />} />
      <Route path="/certificates/:code" element={<Certificate />} />
    </Shell>
  );
}
