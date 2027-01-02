import type { Fee, LessonLock } from '@coderog/contracts';
import { toDecimal } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { api } from '../../api';
import {
  AmountField,
  FinanceMenu,
  PercentField,
  percentText,
  readAmount,
  readPercent,
  useMoney,
  usePercent,
} from '../../components/money';
import {
  Button,
  buttonStyle,
  Checkbox,
  Field,
  Form,
  LIST,
  LoadState,
  More,
  Page,
  Select,
} from '../../components/ui';
import { useAction, useMore } from '../../hooks';
import { useCan } from '../../session';

export default function Fees() {
  const { t } = useTranslation();
  const can = useCan();
  const list = useMore<Fee>('/fees?');
  const { data, error, reload, setData } = list;
  return (
    <Page title={t('fees')}>
      <FinanceMenu />
      <p className="mt-3 max-w-prose text-slate-700">{t('feesHint')}</p>
      {can('finance.manage') && (
        <p className="mt-4">
          <Link to="/finance/fees/new" className={buttonStyle('main')}>
            {t('addFee')}
          </Link>
        </p>
      )}
      {!data ? (
        <LoadState error={error} reload={reload} />
      ) : data.items.length === 0 ? (
        <p className="mt-6">{t('noFees')}</p>
      ) : (
        <ul className={LIST}>
          {data.items.map((fee) => (
            <FeeItem
              key={fee.id}
              fee={fee}
              onChange={(changed) =>
                setData({
                  ...data,
                  items: data.items.map((item) => (item.id === changed.id ? changed : item)),
                })
              }
            />
          ))}
        </ul>
      )}
      <More list={list} />
    </Page>
  );
}

function FeeItem({ fee, onChange }: { fee: Fee; onChange: (fee: Fee) => void }) {
  const { t, i18n } = useTranslation();
  const can = useCan();
  const money = useMoney();
  const percent = usePercent();
  const [editing, setEditing] = useState(false);
  const month = new Intl.DateTimeFormat(i18n.language, {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
  const monthOf = (day: string) => month.format(new Date(`${day}T00:00:00Z`));
  return (
    <li className="p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <bdi className="min-w-0 font-semibold break-words">{fee.name}</bdi>
        <span className="font-semibold">
          <bdi>{money(fee.amount, fee.currency)}</bdi>
          {fee.schedule === 'monthly' && ` ${t('perMonth')}`}
        </span>
      </div>
      <p className="flex flex-wrap gap-x-4 text-sm text-slate-600">
        <bdi>{fee.courseTitle}</bdi>
        {fee.className && <bdi>{fee.className}</bdi>}
        {fee.schedule === 'monthly' && (
          <span>{t('fromMonth', { month: monthOf(fee.startsOn) })}</span>
        )}
        {fee.endsOn && <span>{t('toMonth', { month: monthOf(fee.endsOn) })}</span>}
        {fee.taxRate > 0 && <span>{t('plusTax', { rate: percent(fee.taxRate) })}</span>}
        <span>{t('daysToPayCount', { days: fee.dueDays })}</span>
        {fee.lessonLock !== 'never' && (
          <span>
            {t('lessonLock')}: {t(`lessonLock.${fee.lessonLock}`)}
          </span>
        )}
        {!fee.active && <strong>{t('stopped')}</strong>}
      </p>
      {can('finance.manage') &&
        (editing ? (
          <EditFee
            fee={fee}
            onClose={() => setEditing(false)}
            onChange={(changed) => {
              setEditing(false);
              onChange(changed);
            }}
          />
        ) : (
          <div className="mt-2">
            <Button
              aria-label={t('changeNamed', { name: fee.name })}
              onClick={() => setEditing(true)}
            >
              {t('edit')}
            </Button>
          </div>
        ))}
    </li>
  );
}

function EditFee({
  fee,
  onChange,
  onClose,
}: {
  fee: Fee;
  onChange: (fee: Fee) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(fee.name);
  const [amount, setAmount] = useState(toDecimal(fee.amount, fee.currency));
  const [dueDays, setDueDays] = useState(String(fee.dueDays));
  const [taxRate, setTaxRate] = useState(percentText(fee.taxRate));
  const [lastMonth, setLastMonth] = useState(fee.endsOn?.slice(0, 7) ?? '');
  const [lessonLock, setLessonLock] = useState(fee.lessonLock);
  const [active, setActive] = useState(fee.active);
  const { run, ...state } = useAction(async () => {
    onChange(
      await api<Fee>('PATCH', `/fees/${fee.id}`, {
        name,
        amount: readAmount(amount, fee.currency),
        dueDays: Number(dueDays),
        taxRate: readPercent(taxRate),
        ...(fee.schedule === 'monthly' && { endsOn: lastMonth ? `${lastMonth}-01` : null }),
        lessonLock,
        active,
      }),
    );
  });
  return (
    <div className="max-w-xl">
      <p className="mt-3 text-slate-700">{t('changeFeeHint')}</p>
      <Form onSubmit={() => void run()} submit={t('save')} {...state}>
        <Field
          label={t('name')}
          value={name}
          onChange={(event) => setName(event.target.value)}
          required
          maxLength={200}
        />
        <AmountField
          label={t('amount')}
          currency={fee.currency}
          value={amount}
          onChange={setAmount}
          required
        />
        <PercentField label={t('tax')} value={taxRate} onChange={setTaxRate} required />
        <DaysToPay value={dueDays} onChange={setDueDays} />
        <LessonLockSelect value={lessonLock} onChange={setLessonLock} />
        {fee.schedule === 'monthly' && (
          <MonthField
            label={t('lastMonth')}
            hint={t('noEndHint')}
            value={lastMonth}
            onChange={setLastMonth}
          />
        )}
        <div className="mt-3">
          <Checkbox
            label={t('feeActive')}
            checked={active}
            onChange={(event) => setActive(event.target.checked)}
          />
        </div>
      </Form>
      <div className="mt-3">
        <Button onClick={onClose}>{t('cancel')}</Button>
      </div>
    </div>
  );
}

export function DaysToPay({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <Field
      label={t('daysToPay')}
      type="number"
      min={0}
      max={90}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      required
    />
  );
}

/** Whether an unpaid invoice of this fee closes the lessons of the course. */
export function LessonLockSelect({
  value,
  onChange,
}: {
  value: LessonLock;
  onChange: (value: LessonLock) => void;
}) {
  const { t } = useTranslation();
  return (
    <Select
      label={t('lessonLock')}
      hint={t('lessonLockHint')}
      value={value}
      onChange={(event) => onChange(event.target.value as LessonLock)}
    >
      {(['never', 'overdue', 'unpaid'] as const).map((when) => (
        <option key={when} value={when}>
          {t(`lessonLock.${when}`)}
        </option>
      ))}
    </Select>
  );
}

export function MonthField({
  label,
  hint,
  value,
  onChange,
  required = false,
}: {
  label: string;
  hint?: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
}) {
  return (
    <Field
      label={label}
      {...(hint && { hint })}
      type="month"
      // Browsers without a month picker show a text field.
      placeholder="2027-03"
      pattern="\d{4}-(0[1-9]|1[0-2])"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      required={required}
    />
  );
}
