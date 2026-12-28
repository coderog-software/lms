import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { ExportPeriod } from '../../components/Export';
import { FinanceMenu } from '../../components/money';
import { PaymentList } from '../../components/PaymentList';
import { Filters, Page } from '../../components/ui';

const SHOW = ['received', 'review', 'credit', 'all'] as const;

export default function Payments() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const show = SHOW.find((item) => item === params.get('show')) ?? 'received';
  return (
    <Page title={t('payments')}>
      <FinanceMenu />
      <Filters
        label={t('status')}
        items={SHOW.map((item) => [item, item === 'all' ? t('all') : t(`showPayments.${item}`)])}
        value={show}
        onChange={(value) => setParams(value === 'received' ? {} : { show: value })}
      />
      {show === 'credit' && <p className="mt-3 max-w-prose text-slate-700">{t('creditHint')}</p>}
      <PaymentList query={`show=${show}`} withStudent />
      <ExportPeriod label={t('exportFile')} path="/exports/payments?" />
    </Page>
  );
}
