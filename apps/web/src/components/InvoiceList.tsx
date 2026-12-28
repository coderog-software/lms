import type { Invoice } from '@coderog/contracts';
import { useTranslation } from 'react-i18next';
import { useMore } from '../hooks';
import { InvoiceBadge, LIST, MoneyRow, useDay, useMoney } from './money';
import { LoadState, More } from './ui';

export function InvoiceRow({
  invoice,
  to,
  withStudent,
}: {
  invoice: Invoice;
  to: string;
  withStudent: boolean;
}) {
  const { t } = useTranslation();
  const money = useMoney();
  const day = useDay();
  const { state, total, due, currency } = invoice;
  return (
    <MoneyRow
      to={to}
      title={withStudent ? invoice.studentName : invoice.title}
      badge={<InvoiceBadge state={state} overdue={invoice.overdue} />}
      amount={money(total, currency)}
    >
      <bdi>{invoice.number}</bdi>
      {withStudent && <bdi>{invoice.title}</bdi>}
      {state === 'open' && <span>{t('payUntil', { day: day(invoice.dueOn) })}</span>}
      {state === 'open' && due < total && (
        <span>{t('stillDue', { amount: money(due, currency) })}</span>
      )}
    </MoneyRow>
  );
}

/** Invoices for the office. `query` can be empty. */
export function InvoiceList({ query, withStudent }: { query: string; withStudent: boolean }) {
  const { t } = useTranslation();
  const list = useMore<Invoice>(`/invoices?${query}`);
  if (!list.data) return <LoadState error={list.error} reload={list.reload} />;
  if (list.data.items.length === 0) return <p className="mt-4">{t('nothingFound')}</p>;
  return (
    <>
      <ul className={LIST}>
        {list.data.items.map((invoice) => (
          <InvoiceRow
            key={invoice.id}
            invoice={invoice}
            to={`/finance/invoices/${invoice.id}`}
            withStudent={withStudent}
          />
        ))}
      </ul>
      <More list={list} />
    </>
  );
}
