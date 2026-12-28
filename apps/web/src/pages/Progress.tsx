import type { ChildList } from '@coderog/contracts';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { StudentRecord } from '../components/StudentRecord';
import { LIST, LoadState, Page } from '../components/ui';
import { useLoad } from '../hooks';
import { useMember } from '../session';

/** How I am doing, or the way to how my children are doing. */
export default function Progress() {
  const { t } = useTranslation();
  const member = useMember();
  const has = (preset: string) => member?.assignments.some((item) => item.preset === preset);
  return (
    <Page title={t('progress')}>
      {has('parent') && <Children />}
      {has('student') && <StudentRecord />}
    </Page>
  );
}

function Children() {
  const { t } = useTranslation();
  const { data, error, reload } = useLoad<ChildList>('/learning/children');
  if (!data) return <LoadState error={error} reload={reload} />;
  if (data.items.length === 0) return <p className="mt-4">{t('noChildren')}</p>;
  return (
    <section aria-label={t('children')} className="mt-4 max-w-2xl">
      <h2 className="text-lg font-semibold">{t('children')}</h2>
      <ul className={LIST}>
        {data.items.map((child) => (
          <li key={child.id} className="px-4 py-2">
            <Link to={`/children/${child.id}`} className="inline-block py-2 underline">
              <bdi>{child.displayName}</bdi>
            </Link>{' '}
            <bdi className="text-sm text-slate-600">
              {child.courses.map(({ title }) => title).join(' · ')}
            </bdi>
          </li>
        ))}
      </ul>
    </section>
  );
}
