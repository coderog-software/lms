import type { CardPage, CardState } from '@coderog/contracts';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { api } from '../api';
import { PayerForm } from '../components/PayerForm';
import { Card, LoadState, Page } from '../components/ui';
import { useLoad } from '../hooks';

/** Says what someone agrees to, and opens the page where they enter a card. */
export default function SaveCard() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const studentId = params.get('studentId') ?? undefined;
  const { data, error, reload } = useLoad<CardState>(
    `/learning/cards${studentId ? `?studentId=${studentId}` : ''}`,
  );
  return (
    <Page title={t('autopay')}>
      <p className="mt-2">
        <Link to="/fees" className="underline">
          {t('allFees')}
        </Link>
      </p>
      {!data ? (
        <LoadState error={error} reload={reload} />
      ) : !data.service ? (
        <p className="mt-4">{t('error.saved_cards_off')}</p>
      ) : (
        <Card title={t('saveCard')}>
          <ul className="list-disc space-y-1 ps-5 text-slate-700">
            <li>{t('agree.when')}</li>
            <li>{t('agree.others')}</li>
            <li>{t('agree.refused')}</li>
            <li>{t('agree.stop')}</li>
            <li>{t('agree.number', { name: data.service.name })}</li>
          </ul>
          <PayerForm
            sandbox={data.service.sandbox}
            submit={t('agreeAndSave')}
            open={(payer) =>
              api<CardPage>('POST', '/learning/cards', { ...(studentId && { studentId }), payer })
            }
          />
        </Card>
      )}
    </Page>
  );
}
