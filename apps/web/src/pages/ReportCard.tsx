import type { ReportCard as Card } from '@coderog/contracts';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { ReportPaper } from '../components/ReportPaper';
import { LoadState, Page } from '../components/ui';
import { useLoad } from '../hooks';

export default function ReportCard() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const { data, error, reload } = useLoad<Card>(`/learning/report-cards/${id}`);
  if (!data) {
    return (
      <Page key="loading" title={t('reportCard')}>
        <LoadState error={error} reload={reload} />
      </Page>
    );
  }
  return (
    <Page key="ready" title={t('reportCard')}>
      <p className="mt-2 print:hidden">
        <Link to="/progress" className="underline">
          {t('progress')}
        </Link>
      </p>
      <ReportPaper card={data} />
    </Page>
  );
}
