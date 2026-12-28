import type { AnnouncementList, MyClassList, Timetable } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { useDateTime, useLoad } from '../hooks';
import { Sessions } from './Sessions';

const DAY = 86_400_000;

/** The next lessons of this week. Shows nothing when there are none. */
export function NextSessions({ child, ownPage = false }: { child?: string; ownPage?: boolean }) {
  const { t } = useTranslation();
  const [now] = useState(Date.now);
  const { data } = useLoad<Timetable>(
    `/timetable?from=${new Date(now).toISOString()}&to=${new Date(now + 7 * DAY).toISOString()}${
      child ? `&studentId=${child}` : ''
    }`,
  );
  if (!data || data.items.length === 0) return null;
  // On the first page, a child has a heading of their own above this one.
  const small = child && !ownPage;
  const Heading = small ? 'h4' : 'h2';
  return (
    <section className="mt-6 max-w-2xl">
      <Heading className={small ? 'font-semibold' : 'text-lg font-semibold'}>
        {t('nextSessions')}
      </Heading>
      <Sessions
        items={data.items.slice(0, small ? 2 : 4)}
        day={small ? 'h4' : 'h3'}
        canJoin={!child}
      />
      <Link
        to={child ? `/timetable?child=${child}` : '/timetable'}
        className="mt-2 inline-block py-2 underline"
      >
        {t('otherWeeks')}
      </Link>
    </section>
  );
}

/** Classes with attendance so far. */
export function MyClasses({ child }: { child?: string }) {
  const { t } = useTranslation();
  const { data } = useLoad<MyClassList>(
    child ? `/learning/children/${child}/classes` : '/learning/classes',
  );
  if (!data || data.items.length === 0) return null;
  const Heading = child ? 'h4' : 'h2';
  return (
    <section className="mt-6 max-w-2xl">
      <Heading className={child ? 'font-semibold' : 'text-lg font-semibold'}>
        {child ? t('classes') : t('myClasses')}
      </Heading>
      <ul className="mt-3 divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
        {data.items.map((item) => (
          <li key={item.id} className="p-4">
            <p className="break-words">
              <bdi className="font-medium">{item.name}</bdi>{' '}
              <bdi className="text-sm text-slate-600">
                {[item.courseTitle, ...item.teachers].join(' · ')}
              </bdi>
            </p>
            <p className="text-sm">
              {t('attendance')}: {t('attendanceCounts', { ...item.attendance })}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function LatestAnnouncements() {
  const { t } = useTranslation();
  const dateTime = useDateTime();
  const { data } = useLoad<AnnouncementList>('/announcements?limit=3');
  if (!data || data.items.length === 0) return null;
  return (
    <section className="mt-6 max-w-2xl">
      <h2 className="text-lg font-semibold">{t('announcements')}</h2>
      <ul className="mt-3 divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
        {data.items.map((item) => (
          <li key={item.id} className="p-4">
            <Link
              to="/announcements"
              className="inline-block py-1 font-medium break-words underline"
            >
              <bdi>{item.title}</bdi>
            </Link>
            <p className="text-sm text-slate-600">
              <bdi>{item.audienceName ?? t('everyone')}</bdi> · {dateTime(item.createdAt)}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}
