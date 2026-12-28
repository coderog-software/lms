import type { PaymentDetail } from '@coderog/contracts';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { useDateTime } from '../hooks';
import { FileList } from './FileList';
import { PaymentBadge, useDay, useMoney } from './money';
import { Button, Card, Details } from './ui';

/** What is known about a payment. It is also the receipt. */
export function PaymentFacts({
  payment,
  invoicePath,
}: {
  payment: PaymentDetail;
  invoicePath: string;
}) {
  const { t } = useTranslation();
  const money = useMoney();
  const day = useDay();
  const dateTime = useDateTime();
  const { currency } = payment;
  const optional: [string, string | null][] = [
    [t('receiptNumber'), payment.number],
    [t('reference'), payment.reference],
    [t('gatewayNumber'), payment.gatewayRef],
    [t('reasonForOffice'), payment.note],
    [t('refunded'), payment.refunded > 0 ? money(payment.refunded, currency) : null],
    [t('creditLeft'), payment.available > 0 ? money(payment.available, currency) : null],
  ];
  return (
    <Card>
      <Details
        items={[
          [t('status'), <PaymentBadge key="status" status={payment.status} />],
          [t('student'), payment.studentName],
          [t('amount'), money(payment.amount, currency)],
          [t('paymentMethod'), t(`method.${payment.method}`)],
          [t('date'), day(payment.paidOn)],
          ...optional.filter((item): item is [string, string] => Boolean(item[1])),
        ]}
      />
      {payment.invoices.length > 0 && (
        <>
          <h2 className="mt-5 font-semibold">{t('invoices')}</h2>
          <ul>
            {payment.invoices.map((invoice) => (
              <li key={invoice.id} className="flex flex-wrap justify-between gap-x-4 py-1">
                <span className="min-w-0 break-words">
                  <Link to={`${invoicePath}/${invoice.id}`} className="underline">
                    <bdi>{invoice.number}</bdi>
                  </Link>{' '}
                  · <bdi>{invoice.title}</bdi>
                </span>
                {invoice.amount > 0 && (
                  <bdi className="tabular-nums">{money(invoice.amount, currency)}</bdi>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {payment.refunds.length > 0 && (
        <>
          <h2 className="mt-5 font-semibold">{t('refunds')}</h2>
          <ul>
            {payment.refunds.map((refund) => (
              <li key={refund.id} className="flex flex-wrap justify-between gap-x-4 py-1">
                <span className="min-w-0 break-words">
                  {t(`refundKind.${refund.kind}`)} · {dateTime(refund.createdAt)}
                  {refund.reason && (
                    <>
                      {' · '}
                      <bdi>{refund.reason}</bdi>
                    </>
                  )}
                </span>
                <bdi className="tabular-nums">{money(refund.amount, currency)}</bdi>
              </li>
            ))}
          </ul>
        </>
      )}
      {payment.files.length > 0 && (
        <>
          <h2 className="mt-5 font-semibold">{t('bankSlip')}</h2>
          <FileList files={payment.files} />
        </>
      )}
      {payment.status === 'succeeded' && (
        <div className="mt-5 print:hidden">
          <Button onClick={() => window.print()}>{t('print')}</Button>
        </div>
      )}
    </Card>
  );
}
