import type { PlatformOverview } from '@coderog/contracts';
import { useTranslation } from 'react-i18next';
import { Link, Navigate } from 'react-router';
import { buttonStyle, LoadState, Page, Totals } from '../components/ui';
import { useLoad } from '../hooks';
import { useAdmin } from '../session';

export function Dashboard() {
  const admin = useAdmin();
  if (admin?.twoFactorSetupRequired) return <Navigate to="/account" replace />;
  return <Overview name={admin?.user.displayName ?? ''} />;
}

function Overview({ name }: { name: string }) {
  const { t } = useTranslation();
  const { data, error, reload } = useLoad<PlatformOverview>('/overview');
  return (
    <Page first title={t('hello', { name })}>
      {data ? (
        <Totals
          items={[
            [t('activeOrganizations'), data.active],
            [t('suspendedOrganizations'), data.suspended],
            [t('newOrganizations'), data.newThisMonth],
          ]}
        />
      ) : (
        <LoadState error={error} reload={reload} />
      )}
      <p className="mt-6">
        <Link to="/organizations/new" className={buttonStyle('main')}>
          {t('addOrganization')}
        </Link>
      </p>
    </Page>
  );
}
