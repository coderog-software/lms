import type { Payment } from '@coderog/contracts';
import { useTranslation } from 'react-i18next';
import { useMore } from '../hooks';
import { LIST, MoneyRow, PaymentBadge, useDay, useMoney } from './money';
import { LoadState, More } from './ui';

/** Payments for the office. */
export function PaymentList({ query, withStudent }: { query: string; withStudent: boolean }) {
  const { t } = useTranslation();
  const money = useMoney();
  const day = useDay();
  const list = useMore<Payment>(`/payments?${query}`);
  if (!list.data) return <LoadState error={list.error} reload={list.reload} />;
  if (list.data.items.length === 0) return <p className="mt-4">{t('nothingFound')}</p>;
  return (
    <>
      <ul className={LIST}>
        {list.data.items.map((payment) => (
          <MoneyRow
            key={payment.id}
            to={`/finance/payments/${payment.id}`}
            title={
              withStudent ? payment.studentName : (payment.number ?? t(`method.${payment.method}`))
            }
            badge={<PaymentBadge status={payment.status} />}
            amount={money(payment.amount, payment.currency)}
          >
            {withStudent && payment.number && <bdi>{payment.number}</bdi>}
            <span>{t(`method.${payment.method}`)}</span>
            <span>{day(payment.paidOn)}</span>
            {payment.refunded > 0 && (
              <span>
                {t('refundedAmount', { amount: money(payment.refunded, payment.currency) })}
              </span>
            )}
            {payment.available > 0 && (
              <span>{t('notUsed', { amount: money(payment.available, payment.currency) })}</span>
            )}
          </MoneyRow>
        ))}
      </ul>
      <More list={list} />
    </>
  );
}
