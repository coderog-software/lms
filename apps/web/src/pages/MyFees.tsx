import type { ChildList } from '@coderog/contracts';
import { useTranslation } from 'react-i18next';
import { MyInvoices } from '../components/MyInvoices';
import { MyCard } from '../components/SavedCard';
import { LoadState, Page } from '../components/ui';
import { useLoad } from '../hooks';
import { useMember } from '../session';

/** What I have to pay, or what my children have to pay. */
export default function MyFees() {
  const { t } = useTranslation();
  const member = useMember();
  const has = (preset: string) => member?.assignments.some((item) => item.preset === preset);
  return (
    <Page title={t('fees')}>
      {has('student') && (
        <>
          <MyInvoices />
          <MyCard />
        </>
      )}
      {has('parent') && <Children />}
    </Page>
  );
}

function Children() {
  const { t } = useTranslation();
  const { data, error, reload } = useLoad<ChildList>('/learning/children');
  if (!data) return <LoadState error={error} reload={reload} />;
  if (data.items.length === 0) return <p className="mt-4">{t('noChildren')}</p>;
  return data.items.map((child) => (
    <section key={child.id} className="mt-6">
      <h2 className="text-lg font-semibold">
        <bdi>{child.displayName}</bdi>
      </h2>
      <MyInvoices child={child.id} />
      <MyCard child={child.id} />
    </section>
  ));
}
