import type { InvoiceDetail } from '@coderog/contracts';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { CouponForm } from '../components/CouponForm';
import { InvoicePaper } from '../components/InvoicePaper';
import { buttonStyle, LoadState, Page } from '../components/ui';
import { useLoad } from '../hooks';

export default function MyInvoice() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const path = `/learning/invoices/${id}`;
  const { data, error, reload, setData } = useLoad<InvoiceDetail>(path);
  if (!data) {
    return (
      <Page key="loading" title={t('invoice')}>
        <LoadState error={error} reload={reload} />
      </Page>
    );
  }
  return (
    <Page key="ready" title={`${t('invoice')} ${data.number}`}>
      <p className="mt-2 print:hidden">
        <Link to="/fees" className="underline">
          {t('allFees')}
        </Link>
      </p>
      <InvoicePaper invoice={data} paymentPath="/fees/payments" />
      {data.state === 'open' && (
        <p className="mt-6 print:hidden">
          <Link to={`/fees/pay?invoices=${id}`} className={buttonStyle('main')}>
            {t('payNow')}
          </Link>
        </p>
      )}
      {data.canUseCoupon && (
        <div className="print:hidden">
          <CouponForm path={path} onChange={setData} />
        </div>
      )}
    </Page>
  );
}
