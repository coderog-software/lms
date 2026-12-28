import type { PaymentDetail } from '@coderog/contracts';
import { MAX_SLIP_FILES } from '@coderog/contracts';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams, useSearchParams } from 'react-router';
import { FileEditor } from '../components/FileEditor';
import { PaymentFacts } from '../components/PaymentFacts';
import { Button, Card, LoadState, Page } from '../components/ui';
import { useLoad } from '../hooks';

const TRIES = 20;

/** The payment page sends people back here, often before the message about the money arrives. */
export default function MyPayment() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const [params] = useSearchParams();
  const cancelled = params.has('cancelled');
  const { data, error, reload, setData } = useLoad<PaymentDetail>(`/learning/payments/${id}`);
  const tries = useRef(0);
  const waiting = data?.status === 'pending' && !cancelled;
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => {
      tries.current += 1;
      if (tries.current > TRIES) clearInterval(timer);
      else reload();
    }, 3000);
    return () => clearInterval(timer);
  }, [waiting, reload]);
  if (!data) {
    return (
      <Page key="loading" title={t('payment')}>
        <LoadState error={error} reload={reload} />
      </Page>
    );
  }
  return (
    <Page key="ready" title={[t('payment'), data.number].filter(Boolean).join(' ')}>
      <div role="status" className="mt-4 max-w-2xl">
        <p>
          {data.status === 'pending' && cancelled
            ? t('paymentText.cancelled')
            : t(`paymentText.${data.status}`)}
        </p>
      </div>
      {data.status === 'pending' && (
        <div className="mt-3">
          <Button onClick={reload}>{t('checkAgain')}</Button>
        </div>
      )}
      <PaymentFacts
        payment={data.status === 'review' ? { ...data, files: [] } : data}
        invoicePath="/fees"
      />
      {data.status === 'review' && (
        <Card title={t('bankSlip')}>
          {data.files.length < MAX_SLIP_FILES ? (
            <FileEditor
              owner={`/learning/payments/${id}`}
              files={data.files}
              onChange={(files) => setData({ ...data, files })}
            />
          ) : (
            <p>
              {t('files')}: {data.files.map(({ name }) => name).join(', ')}
            </p>
          )}
        </Card>
      )}
      <p className="mt-6 print:hidden">
        <Link to="/fees" className="underline">
          {t('allFees')}
        </Link>
      </p>
    </Page>
  );
}
