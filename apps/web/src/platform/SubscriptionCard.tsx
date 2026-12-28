import type { PlanList, Subscription } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { AmountField, readAmount, useDay, useMoney } from '../components/money';
import { Card, Details, Field, Form, LoadState, Select, Success } from '../components/ui';
import { useAction, useLoad } from '../hooks';
import { useAdmin } from '../session';

/** The plan of one organization, and what it has paid for it. */
export function SubscriptionCard({ organizationId }: { organizationId: string }) {
  const { t, i18n } = useTranslation();
  const day = useDay();
  const money = useMoney();
  const admin = useAdmin();
  const count = new Intl.NumberFormat(i18n.language);
  const path = `/organizations/${organizationId}/subscription`;
  const { data, error, reload, setData } = useLoad<Subscription>(path);
  const plans = useLoad<PlanList>('/plans');
  if (!data || !plans.data) {
    return <LoadState error={error ?? plans.error} reload={data ? plans.reload : reload} />;
  }
  const limit = (max: number | null) => (max === null ? t('noLimit') : count.format(max));
  return (
    <Card title={t('plan')}>
      <Details
        items={[
          [t('plan'), data.planName ?? t('noPlan')],
          ...(data.planId
            ? [
                [t('paidUntil'), data.paidUntil ? day(data.paidUntil) : t('noEnd')] as [
                  string,
                  string,
                ],
                [t('mostPeople'), limit(data.maxPeople)] as [string, string],
              ]
            : []),
          [
            t('storageMb'),
            data.maxStorageMb === null
              ? count.format(data.storageMb)
              : t('usedOf', {
                  used: count.format(data.storageMb),
                  max: count.format(data.maxStorageMb),
                }),
          ],
        ]}
      />
      {data.payments.length > 0 && (
        <>
          <h3 className="mt-5 font-semibold">{t('payments')}</h3>
          <ul>
            {data.payments.map((payment) => (
              <li key={payment.id} className="flex flex-wrap justify-between gap-x-4 py-1">
                <span className="min-w-0 break-words">
                  {day(payment.createdAt.slice(0, 10))} · <bdi>{payment.planName}</bdi>
                  {payment.reference && (
                    <>
                      {' · '}
                      <bdi>{payment.reference}</bdi>
                    </>
                  )}
                </span>
                <bdi className="tabular-nums">{money(payment.amount, payment.currency)}</bdi>
              </li>
            ))}
          </ul>
        </>
      )}
      {admin?.role === 'super_admin' && (
        <Change
          key={data.payments[0]?.id}
          path={path}
          data={data}
          plans={plans.data}
          onChange={setData}
        />
      )}
    </Card>
  );
}

function Change({
  path,
  data,
  plans,
  onChange,
}: {
  path: string;
  data: Subscription;
  plans: PlanList;
  onChange: (data: Subscription) => void;
}) {
  const { t } = useTranslation();
  const [planId, setPlanId] = useState(data.planId ?? '');
  const [paidUntil, setPaidUntil] = useState(data.paidUntil ?? '');
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [done, setDone] = useState(false);
  const currency = plans.items.find(({ id }) => id === planId)?.currency ?? '';
  const { run, ...state } = useAction(async () => {
    setDone(false);
    onChange(
      await api<Subscription>('PUT', path, {
        planId: planId || null,
        paidUntil: paidUntil || null,
        payment: amount ? { amount: readAmount(amount, currency), currency, reference } : null,
      }),
    );
    setDone(true);
  });
  return (
    <>
      <h3 className="mt-6 font-semibold">{t('changePlan')}</h3>
      <Form onSubmit={() => void run()} submit={t('save')} {...state}>
        <Select
          label={t('plan')}
          value={planId}
          onChange={(event) => {
            setPlanId(event.target.value);
            if (!event.target.value) setAmount('');
          }}
        >
          <option value="">{t('noPlan')}</option>
          {plans.items.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </Select>
        {planId && (
          <>
            <Field
              label={t('paidUntil')}
              hint={t('noEndHint')}
              type="date"
              value={paidUntil}
              onChange={(event) => setPaidUntil(event.target.value)}
            />
            <AmountField
              label={t('receivedAmount')}
              hint={t('receivedAmountHint')}
              currency={currency}
              value={amount}
              onChange={setAmount}
            />
            <Field
              label={t('reference')}
              value={reference}
              onChange={(event) => setReference(event.target.value)}
              maxLength={200}
            />
          </>
        )}
      </Form>
      <Success>{done && t('saved')}</Success>
    </>
  );
}
