import {
  fromDecimal,
  type InvoiceState,
  type PaymentStatus,
  type Sums,
  toDecimal,
} from '@coderog/contracts';
import { type ReactNode, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, NavLink } from 'react-router';
import { ApiError } from '../api';
import type { TextKey } from '../i18n';
import { useCan } from '../session';
import { Field } from './ui';

/** An amount as people in the reader's language write it. */
export function useMoney(): (amount: number, currency: string) => string {
  const { i18n } = useTranslation();
  return (amount, currency) =>
    // As text, so that no digit is lost on the way.
    new Intl.NumberFormat(i18n.language, { style: 'currency', currency }).format(
      toDecimal(amount, currency) as `${number}`,
    );
}

/** A date without a time, such as 2027-03-31. It is the same day everywhere. */
export function useDay(): (day: string) => string {
  const { i18n } = useTranslation();
  const format = useMemo(
    () => new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeZone: 'UTC' }),
    [i18n.language],
  );
  return (day) => format.format(new Date(`${day}T00:00:00Z`));
}

/** A rate in hundredths of a percent as `7.5%`. */
export function usePercent(): (rate: number) => string {
  const { i18n } = useTranslation();
  return (rate) =>
    new Intl.NumberFormat(i18n.language, { style: 'percent', maximumFractionDigits: 2 }).format(
      rate / 10_000,
    );
}

/** Today on this computer's clock. */
export function today(plusDays = 0): string {
  const date = new Date();
  date.setDate(date.getDate() + plusDays);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Reads what someone typed. Throws an error that a form can show. */
export function readAmount(text: string, currency: string): number {
  const amount = currency ? fromDecimal(text, currency) : null;
  if (amount === null) throw new ApiError('invalid_amount');
  return amount;
}

export const percentText = (rate: number) => String(rate / 100);
export function readPercent(text: string): number {
  const rate = /^\d{1,3}(\.\d{1,2})?$/.test(text.trim()) ? Math.round(Number(text) * 100) : NaN;
  if (!(rate <= 10_000)) throw new ApiError('invalid_percent');
  return rate;
}

interface TextProps {
  label: string;
  hint?: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
}

export function AmountField({
  currency,
  label,
  onChange,
  ...input
}: TextProps & { currency: string }) {
  return (
    <Field
      label={currency ? `${label} (${currency})` : label}
      inputMode="decimal"
      dir="ltr"
      autoComplete="off"
      maxLength={16}
      onChange={(event) => onChange(event.target.value)}
      {...input}
    />
  );
}

export function PercentField({ label, onChange, ...input }: TextProps) {
  return (
    <Field
      label={`${label} (%)`}
      inputMode="decimal"
      dir="ltr"
      autoComplete="off"
      maxLength={6}
      onChange={(event) => onChange(event.target.value)}
      {...input}
    />
  );
}

/** Totals in one or several currencies. */
export function MoneyTotals({ items }: { items: [string, Sums | number][] }) {
  const { i18n } = useTranslation();
  const money = useMoney();
  const count = new Intl.NumberFormat(i18n.language);
  return (
    <dl className="mt-6 grid grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] gap-4">
      {items.map(([label, value]) => (
        <div
          key={label}
          className="flex flex-col-reverse justify-end rounded-lg border border-slate-200 bg-white p-4"
        >
          <dt className="text-sm text-slate-600">{label}</dt>
          <dd className="text-xl font-semibold">
            {typeof value === 'number'
              ? count.format(value)
              : value.length === 0
                ? count.format(0)
                : value.map(({ currency, amount }) => (
                    <span key={currency} className="block">
                      <bdi>{money(amount, currency)}</bdi>
                    </span>
                  ))}
          </dd>
        </div>
      ))}
    </dl>
  );
}

const TONE = {
  good: 'border-green-300 bg-green-50 text-green-900',
  bad: 'border-red-300 bg-red-50 text-red-900',
  open: 'border-amber-400 bg-amber-50 text-amber-950',
  calm: 'border-slate-300 bg-slate-100 text-slate-800',
};
function Badge({ tone, children }: { tone: keyof typeof TONE; children: ReactNode }) {
  return (
    <span className={`rounded border px-2 py-0.5 text-sm whitespace-nowrap ${TONE[tone]}`}>
      {children}
    </span>
  );
}

export function InvoiceBadge({ state, overdue }: { state: InvoiceState; overdue: boolean }) {
  const { t } = useTranslation();
  if (overdue) return <Badge tone="bad">{t('invoiceState.overdue')}</Badge>;
  const tone = { open: 'open', paid: 'good', void: 'calm' } as const;
  return <Badge tone={tone[state]}>{t(`invoiceState.${state}`)}</Badge>;
}

export function PaymentBadge({ status }: { status: PaymentStatus }) {
  const { t } = useTranslation();
  const tone = {
    pending: 'calm',
    review: 'open',
    succeeded: 'good',
    failed: 'bad',
    rejected: 'bad',
  } as const;
  return <Badge tone={tone[status]}>{t(`paymentStatus.${status}`)}</Badge>;
}

const SECTIONS: { to: string; label: TextKey; settings?: boolean }[] = [
  { to: '/finance', label: 'overview' },
  { to: '/finance/invoices', label: 'invoices' },
  { to: '/finance/payments', label: 'payments' },
  { to: '/finance/fees', label: 'fees' },
  { to: '/finance/coupons', label: 'coupons' },
  { to: '/finance/settings', label: 'settings', settings: true },
];
/** The parts of the finance pages. */
export function FinanceMenu() {
  const { t } = useTranslation();
  const can = useCan();
  return (
    <nav aria-label={t('finance')} className="mt-3 print:hidden">
      <ul className="flex flex-wrap gap-x-4">
        {SECTIONS.filter(({ settings }) => !settings || can('finance.settings')).map(
          ({ to, label }) => (
            <li key={to}>
              <NavLink
                to={to}
                end
                className="inline-flex min-h-11 items-center underline aria-[current=page]:font-semibold aria-[current=page]:no-underline"
              >
                {t(label)}
              </NavLink>
            </li>
          ),
        )}
      </ul>
    </nav>
  );
}

/** Buttons that filter a list. */
export function Filters<T extends string>({
  label,
  items,
  value,
  onChange,
}: {
  label: string;
  items: [T, string][];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="mt-4 flex flex-wrap gap-2">
      {items.map(([key, text]) => (
        <button
          key={key}
          type="button"
          aria-pressed={key === value}
          onClick={() => onChange(key)}
          className="min-h-11 rounded border border-slate-500 bg-white px-3 hover:bg-slate-100 aria-pressed:border-slate-700 aria-pressed:bg-slate-700 aria-pressed:text-white"
        >
          {text}
        </button>
      ))}
    </div>
  );
}

export function MoneyRow({
  to,
  title,
  badge,
  amount,
  children,
}: {
  to: string;
  title: ReactNode;
  badge: ReactNode;
  amount: string;
  children: ReactNode;
}) {
  return (
    <li className="p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <Link to={to} className="min-w-0 py-1 font-semibold break-words underline">
          <bdi>{title}</bdi>
        </Link>
        <span className="flex items-baseline gap-3">
          {badge}
          <bdi className="font-semibold tabular-nums">{amount}</bdi>
        </span>
      </div>
      <p className="flex flex-wrap gap-x-4 text-sm text-slate-600">{children}</p>
    </li>
  );
}

export const LIST = 'mt-4 divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white';
