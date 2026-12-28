import type { ReportCard } from '@coderog/contracts';
import { useTranslation } from 'react-i18next';
import { usePercentage, usePoints } from '../hooks';
import { useSite } from '../session';
import { useDay } from './money';
import { Button } from './ui';

/** The report card itself. The browser prints it, or saves it as a PDF. */
export function ReportPaper({ card: { term, content } }: { card: ReportCard }) {
  const { t } = useTranslation();
  const { site } = useSite();
  const day = useDay();
  const percentage = usePercentage();
  const points = usePoints();
  return (
    <section
      aria-label={t('reportCard')}
      className="mt-6 max-w-3xl rounded-lg border border-slate-200 bg-white p-5 print:border-0 print:p-0"
    >
      <div className="flex items-center gap-4">
        {site.branding.logoUrl && (
          <img src={site.branding.logoUrl} alt="" className="size-14 object-contain" />
        )}
        <div className="min-w-0">
          <p className="font-semibold break-words">{site.name}</p>
          <p className="break-words">
            <bdi>{term.title}</bdi>{' '}
            <span className="text-slate-600">
              ({day(term.startsOn)} – {day(term.endsOn)})
            </span>
          </p>
        </div>
      </div>
      <div className="mt-5 flex flex-wrap items-end justify-between gap-4 border-b-2 border-slate-700 pb-4">
        <p className="text-xl font-bold break-words">
          <bdi>{content.studentName}</bdi>
        </p>
        {content.average !== null && (
          <p>
            {t('averageResult')}: <strong className="text-xl">{percentage(content.average)}</strong>{' '}
            <strong className="text-xl">
              <bdi>{content.grade}</bdi>
            </strong>
          </p>
        )}
      </div>
      {content.courses.map((course) => (
        <section
          key={course.courseId}
          className="break-inside-avoid border-b border-slate-200 py-4"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-x-4">
            <h2 className="min-w-0 text-lg font-semibold break-words">
              <bdi>{course.title}</bdi>
            </h2>
            <p className="font-semibold">
              {course.percent === null ? (
                <span className="font-normal text-slate-600">{t('nothingMarked')}</span>
              ) : (
                <>
                  {percentage(course.percent)} <bdi>{course.grade}</bdi>
                </>
              )}
            </p>
          </div>
          {course.items.length > 0 && (
            <ul className="mt-2">
              {course.items.map((item, index) => (
                <li key={index} className="flex flex-wrap justify-between gap-x-4 py-0.5">
                  <bdi className="min-w-0 break-words">{item.title}</bdi>
                  <span className="text-slate-700">{points(item.points, item.maxPoints)}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-2 text-sm text-slate-700">
            {t('attendance')}: {t('attendanceCounts', { ...course.attendance })}
          </p>
          {course.comment && (
            <blockquote className="mt-3 border-s-4 border-slate-300 ps-3">
              <p dir="auto" className="break-words whitespace-pre-line">
                {course.comment}
              </p>
              {course.commentBy && (
                <footer className="text-sm text-slate-600">
                  <bdi>{course.commentBy}</bdi>
                </footer>
              )}
            </blockquote>
          )}
        </section>
      ))}
      <div className="mt-5 print:hidden">
        <Button onClick={() => window.print()}>{t('print')}</Button>
      </div>
    </section>
  );
}
