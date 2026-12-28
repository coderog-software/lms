import type { Coupon } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api';
import { CurrencySelect } from '../../components/choices';
import {
  AmountField,
  FinanceMenu,
  LIST,
  PercentField,
  readAmount,
  readPercent,
  useDay,
  useMoney,
  usePercent,
} from '../../components/money';
import {
  Button,
  Card,
  ErrorMessage,
  Field,
  Form,
  LoadState,
  More,
  Page,
  Select,
} from '../../components/ui';
import { useAction, useMore } from '../../hooks';
import { useCan, useSite } from '../../session';

export default function Coupons() {
  const { t } = useTranslation();
  const can = useCan();
  const money = useMoney();
  const percent = usePercent();
  const day = useDay();
  const list = useMore<Coupon>('/coupons?');
  const { data, error, reload, setData } = list;
  const turn = useAction(async ({ id, active }: Coupon) => {
    const changed = await api<Coupon>('PATCH', `/coupons/${id}`, { active: !active });
    if (data) {
      setData({ ...data, items: data.items.map((item) => (item.id === id ? changed : item)) });
    }
  });
  return (
    <Page title={t('coupons')}>
      <FinanceMenu />
      <p className="mt-3 max-w-prose text-slate-700">{t('couponsHint')}</p>
      {!data ? (
        <LoadState error={error} reload={reload} />
      ) : data.items.length === 0 ? (
        <p className="mt-6">{t('noCoupons')}</p>
      ) : (
        <ul className={LIST}>
          {data.items.map((coupon) => (
            <li key={coupon.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
              <div className="min-w-0">
                <p className="font-semibold">
                  <bdi>{coupon.code}</bdi>
                  {' · '}
                  <bdi>
                    {coupon.percent !== null
                      ? percent(coupon.percent)
                      : money(coupon.amount!, coupon.currency!)}
                  </bdi>
                </p>
                <p className="flex flex-wrap gap-x-4 text-sm text-slate-600">
                  <bdi>{coupon.courseTitle ?? t('everyCourse')}</bdi>
                  <span>
                    {coupon.maxUses === null
                      ? t('usedTimes', { number: coupon.uses })
                      : t('usedTimesOf', { number: coupon.uses, max: coupon.maxUses })}
                  </span>
                  {coupon.startsOn && <span>{t('fromDay', { day: day(coupon.startsOn) })}</span>}
                  {coupon.endsOn && <span>{t('untilDay', { day: day(coupon.endsOn) })}</span>}
                  {!coupon.active && <strong>{t('stopped')}</strong>}
                </p>
              </div>
              {can('finance.manage') && (
                <Button
                  disabled={turn.busy}
                  aria-label={t(coupon.active ? 'stopNamed' : 'startNamed', { name: coupon.code })}
                  onClick={() => void turn.run(coupon)}
                >
                  {t(coupon.active ? 'turnOff' : 'turnOn')}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <ErrorMessage error={turn.error} />
      <More list={list} />
      {can('finance.manage') && data && (
        <NewCoupon
          key={data.items[0]?.id}
          onAdd={(coupon) => setData({ ...data, items: [coupon, ...data.items] })}
        />
      )}
    </Page>
  );
}

function NewCoupon({ onAdd }: { onAdd: (coupon: Coupon) => void }) {
  const { t } = useTranslation();
  const { site } = useSite();
  const courses = useMore<{ id: string; title: string }>('/finance/billable?');
  const [code, setCode] = useState('');
  const [kind, setKind] = useState<'percent' | 'amount'>('percent');
  const [value, setValue] = useState('');
  const [currency, setCurrency] = useState(site.currency);
  const [courseId, setCourseId] = useState('');
  const [startsOn, setStartsOn] = useState('');
  const [endsOn, setEndsOn] = useState('');
  const [maxUses, setMaxUses] = useState('');
  const { run, ...state } = useAction(async () => {
    onAdd(
      await api<Coupon>('POST', '/coupons', {
        code,
        percent: kind === 'percent' ? readPercent(value) : null,
        amount: kind === 'amount' ? readAmount(value, currency) : null,
        currency: kind === 'amount' ? currency : null,
        courseId: courseId || null,
        startsOn: startsOn || null,
        endsOn: endsOn || null,
        maxUses: maxUses ? Number(maxUses) : null,
      }),
    );
  });
  return (
    <Card title={t('addCoupon')}>
      <Form onSubmit={() => void run()} submit={t('addCoupon')} {...state}>
        <Field
          label={t('couponCode')}
          hint={t('couponCodeHint')}
          value={code}
          onChange={(event) => setCode(event.target.value)}
          dir="ltr"
          autoCapitalize="characters"
          autoComplete="off"
          pattern="[A-Za-z0-9\-]{3,30}"
          required
        />
        <Select
          label={t('discount')}
          value={kind}
          onChange={(event) => setKind(event.target.value as typeof kind)}
        >
          <option value="percent">{t('discountKind.percent')}</option>
          <option value="amount">{t('discountKind.amount')}</option>
        </Select>
        {kind === 'percent' ? (
          <PercentField label={t('discount')} value={value} onChange={setValue} required />
        ) : (
          <>
            <CurrencySelect value={currency} onChange={setCurrency} />
            <AmountField
              label={t('amount')}
              currency={currency}
              value={value}
              onChange={setValue}
              required
            />
          </>
        )}
        <Select
          label={t('course')}
          value={courseId}
          onChange={(event) => setCourseId(event.target.value)}
        >
          <option value="">{t('everyCourse')}</option>
          {courses.data?.items.map(({ id, title }) => (
            <option key={id} value={id}>
              {title}
            </option>
          ))}
        </Select>
        <div className="grid gap-x-4 sm:grid-cols-2">
          <Field
            label={t('firstDay')}
            type="date"
            value={startsOn}
            onChange={(event) => setStartsOn(event.target.value)}
          />
          <Field
            label={t('lastDay')}
            type="date"
            value={endsOn}
            onChange={(event) => setEndsOn(event.target.value)}
          />
        </div>
        <Field
          label={t('maxUses')}
          hint={t('maxUsesHint')}
          type="number"
          min={1}
          max={1_000_000}
          value={maxUses}
          onChange={(event) => setMaxUses(event.target.value)}
        />
      </Form>
    </Card>
  );
}
