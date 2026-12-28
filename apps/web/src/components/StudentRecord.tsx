import type { AttendanceHistory, CertificateList, ReportCardList } from '@coderog/contracts';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { useDateTime, useLoad, useMore, usePercentage } from '../hooks';
import { useDay } from './money';
import { LIST, LoadState, More } from './ui';

/** Attendance, report cards and certificates: of a child, or my own without `child`. */
export function StudentRecord({ child }: { child?: string }) {
  const query = child ? `studentId=${child}` : '';
  return (
    <>
      <ReportCards query={query} />
      <Attendance query={query} />
      <Certificates query={query} />
    </>
  );
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="mt-8 max-w-2xl">
      <h2 className="text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function ReportCards({ query }: { query: string }) {
  const { t } = useTranslation();
  const dateTime = useDateTime();
  const percentage = usePercentage();
  const { data, error, reload } = useLoad<ReportCardList>(`/learning/report-cards?${query}`);
  return (
    <Section title={t('reportCards')}>
      {!data ? (
        <LoadState error={error} reload={reload} />
      ) : data.items.length === 0 ? (
        <p className="mt-2">{t('noReportCards')}</p>
      ) : (
        <ul className={LIST}>
          {data.items.map((card) => (
            <li key={card.id} className="flex flex-wrap items-baseline justify-between gap-2 p-4">
              <span className="min-w-0">
                <Link
                  to={`/report-cards/${card.id}`}
                  className="inline-block py-1 font-semibold break-words underline"
                >
                  <bdi>{card.termTitle}</bdi>
                </Link>
                <span className="block text-sm text-slate-600">{dateTime(card.publishedAt)}</span>
              </span>
              {card.average !== null && (
                <span className="font-semibold">
                  <bdi>{card.grade}</bdi> · {percentage(card.average)}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

const MARK = {
  present: 'text-green-800',
  late: 'text-amber-800',
  absent: 'text-red-800',
  excused: 'text-slate-700',
};

function Attendance({ query }: { query: string }) {
  const { t } = useTranslation();
  const dateTime = useDateTime();
  const list = useMore<AttendanceHistory['items'][number]>(`/learning/attendance?${query}`);
  const { data, error, reload } = list as typeof list & { data?: AttendanceHistory };
  return (
    <Section title={t('attendance')}>
      {!data ? (
        <LoadState error={error} reload={reload} />
      ) : data.items.length === 0 ? (
        <p className="mt-2">{t('noAttendance')}</p>
      ) : (
        <>
          <p className="mt-2">{t('attendanceCounts', { ...data.totals })}</p>
          <ul className={LIST}>
            {data.items.map((lesson) => (
              <li key={lesson.id} className="flex flex-wrap justify-between gap-x-4 p-3">
                <span className="min-w-0 break-words">
                  {dateTime(lesson.startsAt)}
                  <bdi className="block text-sm text-slate-600">
                    {lesson.courseTitle} · {lesson.className}
                  </bdi>
                </span>
                <span className={`font-medium ${MARK[lesson.status]}`}>
                  {t(`attendance.${lesson.status}`)}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      <More list={list} />
    </Section>
  );
}

function Certificates({ query }: { query: string }) {
  const { t } = useTranslation();
  const day = useDay();
  const { data } = useLoad<CertificateList>(`/learning/certificates?${query}`);
  // Most people have none, and nothing is missing then.
  if (!data || data.items.length === 0) return null;
  return (
    <Section title={t('certificates')}>
      <ul className={LIST}>
        {data.items.map((certificate) => (
          <li key={certificate.id} className="p-4">
            <Link
              to={`/certificates/${certificate.code}`}
              className="inline-block py-1 font-semibold break-words underline"
            >
              <bdi>{certificate.courseTitle}</bdi>
            </Link>
            <span className="block text-sm text-slate-600">{day(certificate.issuedOn)}</span>
          </li>
        ))}
      </ul>
    </Section>
  );
}
