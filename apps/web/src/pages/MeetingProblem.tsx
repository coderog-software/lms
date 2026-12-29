import { useTranslation } from 'react-i18next';
import { useParams, useSearchParams } from 'react-router';
import { buttonStyle, Card, Page } from '../components/ui';
import { textFor } from '../i18n';

/** The meeting opens in a tab of its own. When it cannot, that tab explains why. */
export default function MeetingProblem() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const [query] = useSearchParams();
  return (
    <Page title={t('meeting')}>
      <Card>
        <p role="alert">{textFor('error', query.get('problem') ?? '', 'error.unknown')}</p>
        <p className="mt-4">
          <a
            href={`/api/v1/sessions/${encodeURIComponent(id)}/meeting`}
            className={buttonStyle('main')}
          >
            {t('tryAgain')}
          </a>
        </p>
      </Card>
    </Page>
  );
}
