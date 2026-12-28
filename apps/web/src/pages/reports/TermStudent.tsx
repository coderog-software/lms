import type { ReportCard } from '@coderog/contracts';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { ReportPaper } from '../../components/ReportPaper';
import { LoadState, Page } from '../../components/ui';
import { useLoad } from '../../hooks';

/** The report card of one student, for the office. */
export default function TermStudent() {
  const { t } = useTranslation();
  const { id = '', studentId = '' } = useParams();
  const { data, error, reload } = useLoad<ReportCard>(`/terms/${id}/students/${studentId}`);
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
        <Link to={`/reports/terms/${id}`} className="underline">
          {t('backToCourse', { name: data.term.title })}
        </Link>
      </p>
      {data.id === null && (
        <p className="mt-4 max-w-3xl rounded border border-amber-400 bg-amber-50 p-3">
          {t('cardPreview')}
        </p>
      )}
      <ReportPaper card={data} />
    </Page>
  );
}
