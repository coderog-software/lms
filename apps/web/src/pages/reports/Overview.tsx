import type { Analytics, CoursePlaces } from '@coderog/contracts';
import { LOW_ATTENDANCE, LOW_RESULT } from '@coderog/contracts';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { MonthChart } from '../../components/MonthChart';
import { today } from '../../components/money';
import { ReportMenu } from '../../components/ReportMenu';
import { Card, Filters, LoadState, Page, Select } from '../../components/ui';
import { useLoad, usePercentage } from '../../hooks';
import { useCan } from '../../session';

const PERIODS = ['1', '3', '6', '12'] as const;

/** The first day of a month: 1 is this month, 3 the one two months ago. */
function firstDay(months: number): string {
  const [year = 0, month = 1] = today().split('-').map(Number);
  return new Date(Date.UTC(year, month - months, 1)).toISOString().slice(0, 10);
}

/** How the courses are doing, and who needs help. */
export default function Overview() {
  const { t } = useTranslation();
  const [months, setMonths] = useState<(typeof PERIODS)[number]>('6');
  const [place, setPlace] = useState('');
  const places = useLoad<CoursePlaces>('/report-places').data;
  const { data, error, reload } = useLoad<Analytics>(
    `/analytics?from=${firstDay(Number(months))}&to=${today()}${place && `&orgUnitId=${place}`}`,
  );
  return (
    <Page title={t('reports')}>
      <ReportMenu />
      <div className="flex flex-wrap items-end gap-x-6">
        <Filters
          label={t('period')}
          items={PERIODS.map((item) => [item, t(`period.${item}`)])}
          value={months}
          onChange={setMonths}
        />
        {places && places.orgUnits.length > 1 && (
          <div>
            <Select
              label={t('place')}
              value={place}
              onChange={(event) => setPlace(event.target.value)}
            >
              <option value="">{t(places.wholeOrganization ? 'wholeOrganization' : 'all')}</option>
              {places.orgUnits.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </Select>
          </div>
        )}
      </div>
      {data ? <Numbers data={data} /> : <LoadState error={error} reload={reload} />}
    </Page>
  );
}

function Numbers({ data: { totals, months, courses, needHelp } }: { data: Analytics }) {
  const { t, i18n } = useTranslation();
  const percentage = usePercentage();
  const count = new Intl.NumberFormat(i18n.language);
  const month = new Intl.DateTimeFormat(i18n.language, {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
  const column = (key: 'newEnrollments' | 'attendance' | 'result') =>
    months.map((item) => ({ month: item.month, value: item[key] }));
  return (
    <>
      <dl className="mt-6 grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-4">
        {(
          [
            [t('students'), count.format(totals.students)],
            [t('newEnrollments'), count.format(totals.newEnrollments)],
            [t('lessonsHeld'), count.format(totals.lessonsHeld)],
            [t('attendance'), percentage(totals.attendance)],
            [t('averageResult'), percentage(totals.result)],
          ] as const
        ).map(([label, value]) => (
          <div
            key={label}
            className="flex flex-col-reverse justify-end rounded-lg border border-slate-200 bg-white p-4"
          >
            <dt className="text-sm text-slate-600">{label}</dt>
            <dd className="text-2xl font-semibold">{value}</dd>
          </div>
        ))}
      </dl>
      {months.length > 1 && (
        <section aria-label={t('byMonth')} className="mt-8">
          <h2 className="text-lg font-semibold">{t('byMonth')}</h2>
          <div className="mt-3 grid gap-4 md:grid-cols-3">
            <MonthChart title={t('attendance')} items={column('attendance')} percent />
            <MonthChart title={t('averageResult')} items={column('result')} percent />
            <MonthChart title={t('newEnrollments')} items={column('newEnrollments')} />
          </div>
          <details className="mt-3">
            <summary className="cursor-pointer py-2 underline">{t('asTable')}</summary>
            <Table
              label={t('byMonth')}
              head={[t('month'), t('attendance'), t('averageResult'), t('newEnrollments')]}
              rows={months.map((item) => ({
                id: item.month,
                name: month.format(new Date(`${item.month}-01T00:00:00Z`)),
                cells: [
                  percentage(item.attendance),
                  percentage(item.result),
                  count.format(item.newEnrollments),
                ],
              }))}
            />
          </details>
        </section>
      )}
      <NeedHelp people={needHelp} />
      <section className="mt-8">
        <h2 className="text-lg font-semibold">{t('courses')}</h2>
        {courses.length === 0 ? (
          <p className="mt-2">{t('noCourses')}</p>
        ) : (
          <Table
            label={t('courses')}
            head={[
              t('course'),
              t('students'),
              t('attendance'),
              t('averageResult'),
              t('lessonsFinished'),
            ]}
            rows={courses.map((course) => ({
              id: course.id,
              name: (
                <Link to={`/courses/${course.id}`} className="inline-block py-1 underline">
                  <bdi>{course.title}</bdi>
                </Link>
              ),
              cells: [
                count.format(course.students),
                percentage(course.attendance),
                percentage(course.result),
                percentage(course.progress),
              ],
            }))}
          />
        )}
      </section>
    </>
  );
}

function NeedHelp({ people }: { people: Analytics['needHelp'] }) {
  const { t } = useTranslation();
  const can = useCan();
  const percentage = usePercentage();
  return (
    <Card title={t('needHelp')}>
      <p className="text-slate-700">
        {t('needHelpHint', {
          attendance: percentage(LOW_ATTENDANCE),
          result: percentage(LOW_RESULT),
        })}
      </p>
      {people.length === 0 ? (
        <p className="mt-3">{t('nobodyNeedsHelp')}</p>
      ) : (
        <ul className="mt-2 divide-y divide-slate-200">
          {people.map((person) => (
            <li
              key={person.id}
              className="flex flex-wrap items-baseline justify-between gap-x-4 py-2"
            >
              {can('users.read') ? (
                <Link
                  to={`/people/${person.id}`}
                  className="inline-block min-w-0 py-1 break-words underline"
                >
                  <bdi>{person.displayName}</bdi>
                </Link>
              ) : (
                <bdi className="min-w-0 break-words">{person.displayName}</bdi>
              )}
              <span className="flex flex-wrap gap-x-4 text-sm">
                {person.attendance !== null && (
                  <span>
                    {t('attendance')}: {percentage(person.attendance)}
                  </span>
                )}
                {person.result !== null && (
                  <span>
                    {t('averageResult')}: {percentage(person.result)}
                  </span>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function Table({
  label,
  head,
  rows,
}: {
  label: string;
  head: string[];
  rows: { id: string; name: ReactNode; cells: string[] }[];
}) {
  const cell = 'border border-slate-200 px-3 py-2';
  return (
    <div role="region" aria-label={label} tabIndex={0} className="mt-3 overflow-x-auto">
      <table className="border-collapse bg-white">
        <thead>
          <tr>
            {head.map((name, index) => (
              <th
                key={name}
                scope="col"
                className={`${cell} align-bottom font-medium ${index ? 'text-end' : 'text-start'}`}
              >
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ id, name, cells }) => (
            <tr key={id}>
              <th scope="row" className={`${cell} text-start font-medium`}>
                {name}
              </th>
              {cells.map((value, index) => (
                <td key={index} className={`${cell} text-end tabular-nums`}>
                  {value}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
