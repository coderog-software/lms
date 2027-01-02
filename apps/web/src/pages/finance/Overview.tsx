import type { BilledStudentList, FinanceOverview } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { FinanceMenu, MoneyTotals } from '../../components/money';
import { Button, Field, LIST, LoadState, Page } from '../../components/ui';
import { useLoad } from '../../hooks';

export default function Overview() {
  const { t } = useTranslation();
  const { data, error, reload } = useLoad<FinanceOverview>('/finance/overview');
  return (
    <Page title={t('finance')}>
      <FinanceMenu />
      {!data ? (
        <LoadState error={error} reload={reload} />
      ) : (
        <>
          <MoneyTotals
            items={[
              [t('receivedThisMonth'), data.receivedThisMonth],
              [t('leftToPay'), data.due],
              [t('invoiceState.overdue'), data.overdue],
            ]}
          />
          {data.gatewayProblem && (
            <p className="mt-4 max-w-2xl rounded border border-red-300 bg-red-50 p-3 text-red-900">
              {t('gatewayProblem')}
            </p>
          )}
          <ul className="mt-4">
            {(
              [
                [data.slipsToCheck, 'slipsToCheck', '/finance/payments?show=review'],
                [data.overdueInvoices, 'overdueInvoices', '/finance/invoices?show=overdue'],
                [data.creditPayments, 'creditPayments', '/finance/payments?show=credit'],
              ] as const
            )
              .filter(([number]) => number > 0)
              .map(([number, text, to]) => (
                <li key={text}>
                  <Link to={to} className="inline-block py-2 underline">
                    {t(text, { number })}
                  </Link>
                </li>
              ))}
          </ul>
        </>
      )}
      <Students />
    </Page>
  );
}

function Students() {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const { data, error, reload } = useLoad<BilledStudentList>(
    `/finance/students?search=${encodeURIComponent(search)}`,
  );
  return (
    <section className="mt-8 max-w-2xl">
      <h2 className="text-lg font-semibold">{t('students')}</h2>
      <p className="mt-1 text-slate-700">{t('billedStudentsHint')}</p>
      <form
        role="search"
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          setSearch(text);
        }}
      >
        <Field
          label={t('searchPeople')}
          type="search"
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <Button type="submit">{t('search')}</Button>
      </form>
      {!data ? (
        <LoadState error={error} reload={reload} />
      ) : data.items.length === 0 ? (
        <p className="mt-4">{t('nobodyFound')}</p>
      ) : (
        <ul className={LIST}>
          {data.items.map((student) => (
            <li key={student.id} className="px-4 py-2">
              <Link to={`/finance/students/${student.id}`} className="inline-block py-2 underline">
                <bdi>{student.displayName}</bdi>
              </Link>{' '}
              <bdi className="text-sm text-slate-600">{student.contact}</bdi>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
