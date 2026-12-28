import type { InvoiceDetail } from '@coderog/contracts';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { InvoiceBadge, useDay, useMoney, usePercent } from './money';
import { Button } from './ui';

/** The invoice itself. The browser prints it, or saves it as a PDF. */
export function InvoicePaper({
  invoice,
  paymentPath,
}: {
  invoice: InvoiceDetail;
  paymentPath: string;
}) {
  const { t, i18n } = useTranslation();
  const money = useMoney();
  const day = useDay();
  const percent = usePercent();
  const count = new Intl.NumberFormat(i18n.language);
  const { currency } = invoice;
  const sums: [string, number, boolean?][] = [
    ...(invoice.discount > 0 || invoice.tax > 0
      ? [[t('subtotal'), invoice.subtotal] as [string, number]]
      : []),
    ...(invoice.discount > 0
      ? [
          [
            invoice.couponCode ? `${t('discount')} (${invoice.couponCode})` : t('discount'),
            -invoice.discount,
          ] as [string, number],
        ]
      : []),
    ...(invoice.tax > 0
      ? [
          [`${invoice.taxName || t('tax')} (${percent(invoice.taxRate)})`, invoice.tax] as [
            string,
            number,
          ],
        ]
      : []),
    [t('total'), invoice.total, true],
    ...(invoice.credited > 0 ? [[t('credited'), -invoice.credited] as [string, number]] : []),
    ...(invoice.paid > 0 ? [[t('paidAmount'), -invoice.paid] as [string, number]] : []),
    ...(invoice.state === 'open' && invoice.due < invoice.total
      ? [[t('leftToPay'), invoice.due, true] as [string, number, boolean]]
      : []),
  ];
  const signed = (amount: number) =>
    amount < 0 ? `−${money(-amount, currency)}` : money(amount, currency);
  return (
    <section
      aria-label={t('invoice')}
      className="mt-6 max-w-3xl rounded-lg border border-slate-200 bg-white p-5 print:border-0 print:p-0"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="font-semibold">
            <bdi>{invoice.organization}</bdi>
          </p>
          {invoice.details && (
            <p dir="auto" className="whitespace-pre-line text-slate-700">
              {invoice.details}
            </p>
          )}
        </div>
        <InvoiceBadge state={invoice.state} overdue={invoice.overdue} />
      </div>
      <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-6 gap-y-1">
        {(
          [
            [t('invoiceFor'), invoice.studentName],
            [t('invoiceNumber'), invoice.number],
            [t('issuedOn'), day(invoice.issuedOn)],
            [t('dueOn'), day(invoice.dueOn)],
          ] as const
        ).map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-slate-600">{label}</dt>
            <dd className="min-w-0 break-words">
              <bdi>{value}</bdi>
            </dd>
          </div>
        ))}
      </dl>
      <table className="mt-5 w-full">
        <thead>
          <tr className="border-b border-slate-300 text-sm text-slate-600">
            <th scope="col" className="py-2 text-start font-medium">
              {t('description')}
            </th>
            <th scope="col" className="py-2 text-end font-medium">
              {t('amount')}
            </th>
          </tr>
        </thead>
        <tbody>
          {invoice.lines.map((line, index) => (
            <tr key={index} className="border-b border-slate-200 align-top">
              <td className="py-2 break-words">
                <bdi>{line.text}</bdi>
                {line.quantity > 1 && (
                  <span className="block text-sm text-slate-600">
                    {count.format(line.quantity)} × {money(line.unitAmount, currency)}
                  </span>
                )}
              </td>
              <td className="py-2 ps-4 text-end tabular-nums">
                <bdi>{money(line.amount, currency)}</bdi>
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          {sums.map(([label, amount, strong]) => (
            <tr key={label} className={strong ? 'font-semibold' : ''}>
              <th
                scope="row"
                className={`pt-2 text-end ${strong ? 'font-semibold' : 'font-normal'}`}
              >
                <bdi>{label}</bdi>
              </th>
              <td className="ps-4 pt-2 text-end tabular-nums">
                <bdi>{signed(amount)}</bdi>
              </td>
            </tr>
          ))}
        </tfoot>
      </table>
      {invoice.note && (
        <p dir="auto" className="mt-4 break-words whitespace-pre-line">
          {invoice.note}
        </p>
      )}
      {invoice.payments.length > 0 && (
        <>
          <h2 className="mt-6 font-semibold">{t('payments')}</h2>
          <ul>
            {invoice.payments.map((payment) => (
              <li key={payment.id} className="flex flex-wrap justify-between gap-x-4 py-1">
                <span>
                  <Link to={`${paymentPath}/${payment.id}`} className="underline">
                    <bdi>{payment.number}</bdi>
                  </Link>
                  {' · '}
                  {t(`method.${payment.method}`)} · {day(payment.paidOn)}
                </span>
                <bdi className="tabular-nums">{money(payment.amount, currency)}</bdi>
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="mt-5 print:hidden">
        <Button onClick={() => window.print()}>{t('print')}</Button>
      </div>
    </section>
  );
}
