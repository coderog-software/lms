import type { Overview, PresetRoleKey } from '@coderog/contracts';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { AssignmentName } from '../components/AssignmentName';
import { Branches } from '../components/Branches';
import { Children, MyCourses, PublicCourses } from '../components/HomeCourses';
import { LatestAnnouncements, MyClasses, NextSessions } from '../components/HomeClasses';
import { NextTasks } from '../components/Tasks';
import { Card, LoadState, Page, Totals } from '../components/ui';
import { useDateTime, useLoad } from '../hooks';
import type { TextKey } from '../i18n';
import { useCan, useMember, useSite } from '../session';

export function Home() {
  const { t } = useTranslation();
  const { site } = useSite();
  const can = useCan();
  const member = useMember();
  if (member) {
    const has = (preset: PresetRoleKey) =>
      member.assignments.some((assignment) => assignment.preset === preset);
    return (
      <Page first title={t('hello', { name: member.user.displayName })}>
        {can('organization.manage') && !member.twoFactorSetupRequired && <Dashboard />}
        {!member.twoFactorSetupRequired && (
          <>
            <LatestAnnouncements />
            <NextSessions />
          </>
        )}
        {has('parent') && <Children />}
        {has('student') && (
          <>
            {!member.twoFactorSetupRequired && <NextTasks />}
            <MyClasses />
            <MyCourses />
          </>
        )}
        <h2 className="mt-8 text-lg font-semibold">{t('yourRoles')}</h2>
        <ul className="mt-2 list-inside list-disc">
          {member.assignments.map((assignment) => (
            <li key={assignment.id}>
              <AssignmentName assignment={assignment} />
            </li>
          ))}
        </ul>
      </Page>
    );
  }
  return (
    <Page first title={t('welcome', { name: site.name })}>
      <PublicCourses />
      {site.type !== 'individual_tutor' && <Branches />}
    </Page>
  );
}

/** For the people who run the organization: a few totals, and what is left to set up. */
function Dashboard() {
  const { t } = useTranslation();
  const { site } = useSite();
  const dateTime = useDateTime();
  const { data, error, reload } = useLoad<Overview>('/organization/overview');
  if (!data) return <LoadState error={error} reload={reload} />;

  const solo = site.type === 'individual_tutor';
  const steps: { done: boolean; to: string; text: TextKey }[] = [
    { done: data.hasLogo, to: '/settings', text: 'step.logo' },
    ...(solo ? [] : [{ done: data.branches > 1, to: '/branches', text: 'step.branches' as const }]),
    { done: data.activePeople + data.invitedPeople > 1, to: '/people/new', text: 'step.people' },
    { done: data.courses > 0, to: '/courses/new', text: 'step.course' },
  ];
  return (
    <>
      {data.deletionAt && (
        <p className="mt-6 max-w-2xl rounded border border-red-300 bg-red-50 p-3 text-red-900">
          {t('deletionPlanned', { time: dateTime(data.deletionAt) })}{' '}
          <Link to="/settings" className="underline">
            {t('settings')}
          </Link>
        </p>
      )}
      <Totals
        items={[
          [t('activePeople'), data.activePeople],
          [t('invitedPeople'), data.invitedPeople],
          ...(solo ? [] : [[t('places'), data.branches] as [string, number]]),
        ]}
      />
      {steps.some((step) => !step.done) && (
        <Card title={t('gettingStarted')}>
          <ul>
            {steps.map(({ done, to, text }) => (
              <li key={text} className="flex min-h-11 items-center gap-3">
                <span aria-hidden="true">{done ? '✓' : '○'}</span>
                {done ? (
                  <span className="text-slate-600">
                    {t(text)} <span className="sr-only">({t('done')})</span>
                  </span>
                ) : (
                  <Link to={to} className="py-2 underline">
                    {t(text)}
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}
