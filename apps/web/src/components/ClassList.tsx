import type { ClassSummary } from '@coderog/contracts';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import type { useMore } from '../hooks';
import { LoadState, More } from './ui';

export function ClassList({
  list,
  empty,
}: {
  list: ReturnType<typeof useMore<ClassSummary>>;
  empty: string;
}) {
  const { t } = useTranslation();
  const { data, error, reload } = list;
  if (!data) return <LoadState error={error} reload={reload} />;
  if (data.items.length === 0) return <p className="mt-6">{empty}</p>;
  return (
    <>
      <ul className="mt-6 divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
        {data.items.map((item) => (
          <li key={item.id} className="p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <Link to={`/classes/${item.id}`} className="py-1 font-semibold underline">
                <bdi>{item.name}</bdi>
              </Link>
              <span className="text-sm text-slate-600">{t(`status.${item.status}`)}</span>
            </div>
            <p className="flex flex-wrap gap-x-4 text-sm text-slate-600">
              <bdi>{item.courseTitle}</bdi>
              {item.orgUnitName && <bdi>{item.orgUnitName}</bdi>}
              <span>{t('studentCount', { number: item.studentCount })}</span>
            </p>
          </li>
        ))}
      </ul>
      <More list={list} />
    </>
  );
}
