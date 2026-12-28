import type { Gradebook } from '@coderog/contracts';
import { useTranslation } from 'react-i18next';
import { Link, useParams, useSearchParams } from 'react-router';
import { ExportButton } from '../components/Export';
import { buttonStyle, LoadState, More, Page } from '../components/ui';
import { useMore } from '../hooks';

type Student = Gradebook['items'][number];

/** Students and their best results, for a course or one class of it. */
export default function Grades() {
  const { t, i18n } = useTranslation();
  const { id = '' } = useParams();
  const [search] = useSearchParams();
  const classId = search.get('class');
  const list = useMore<Student>(`/grades?courseId=${id}${classId ? `&classId=${classId}` : ''}`);
  // The columns come with every part of the list.
  const { data, error, reload } = list as typeof list & { data?: Gradebook };
  const format = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 2 });
  if (!data) {
    return (
      <Page key="loading" title={t('grades')}>
        <LoadState error={error} reload={reload} />
      </Page>
    );
  }
  const cell = 'border border-slate-200 px-3 py-2 text-start';
  return (
    <Page key="ready" title={t('grades')}>
      <Link
        to={classId ? `/classes/${classId}` : `/courses/${id}`}
        className={`mt-3 ${buttonStyle('plain')}`}
      >
        {t('back')}
      </Link>
      {data.assessments.length === 0 || data.items.length === 0 ? (
        <p className="mt-6">{t(data.items.length === 0 ? 'noStudents' : 'noTasks')}</p>
      ) : (
        <div role="region" aria-label={t('grades')} tabIndex={0} className="mt-6 overflow-x-auto">
          <table className="border-collapse bg-white">
            <thead>
              <tr>
                <th scope="col" className={cell}>
                  {t('role.student')}
                </th>
                {data.assessments.map((column) => (
                  <th key={column.id} scope="col" className={`${cell} align-top`}>
                    <Link to={`/assessments/${column.id}/results`} className="underline">
                      <bdi>{column.title}</bdi>
                    </Link>
                    <span className="block text-sm font-normal text-slate-600">
                      {[column.className, `/ ${format.format(column.maxPoints)}`]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.items.map((student) => (
                <tr key={student.id}>
                  <th scope="row" className={`${cell} font-medium`}>
                    <bdi>{student.displayName}</bdi>
                  </th>
                  {data.assessments.map(({ id: column }) => (
                    <td key={column} className={`${cell} tabular-nums`}>
                      {student.points[column] === undefined ? (
                        <span aria-label={t('nothingYet')}>–</span>
                      ) : (
                        format.format(student.points[column])
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <More list={list} />
      {data.assessments.length > 0 && data.items.length > 0 && (
        <ExportButton
          label={t('exportFile')}
          path={`/exports/grades?courseId=${id}${classId ? `&classId=${classId}` : ''}`}
        />
      )}
    </Page>
  );
}
