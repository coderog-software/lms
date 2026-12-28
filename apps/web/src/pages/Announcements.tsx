import { useTranslation } from 'react-i18next';
import { Announcements } from '../components/Announcements';
import { Page } from '../components/ui';
import { useCan } from '../session';

export default function AnnouncementsPage() {
  const { t } = useTranslation();
  const can = useCan();
  return (
    <Page title={t('announcements')}>
      <Announcements canWrite={can('announcements.publish')} />
    </Page>
  );
}
