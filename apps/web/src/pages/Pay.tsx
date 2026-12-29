import {
  type Checkout,
  FILE_TYPES,
  type InvoiceDetail,
  type PaymentDetail,
  type PaymentOptions,
  toDecimal,
} from '@coderog/contracts';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { api, ApiError } from '../api';
import { CountrySelect } from '../components/choices';
import { AmountField, readAmount, today, useMoney } from '../components/money';
import { Card, Field, Form, LoadState, Page, Select } from '../components/ui';
import { useAction, useLoad } from '../hooks';
import { countries } from '../intl';
import { useMember } from '../session';
import { uploadFile } from '../upload';

/** Chooses how to pay these invoices. */
export default function Pay() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const wanted = params.get('invoices') ?? '';
  const options = useLoad<PaymentOptions>('/learning/payment-options');
  const [invoices, setInvoices] = useState<InvoiceDetail[]>();
  const load = useAction(async () => {
    const ids = wanted.split(',').filter(Boolean).slice(0, 20);
    setInvoices(
      await Promise.all(ids.map((id) => api<InvoiceDetail>('GET', `/learning/invoices/${id}`))),
    );
  });
  const { run } = load;
  // Once: the list in the address does not change on this page.
  useEffect(() => void run(), []);
  const open = invoices?.filter(({ state }) => state === 'open') ?? [];
  const first = open[0];
  const ready = options.data && invoices;
  return (
    <Page title={t('payFees')}>
      <p className="mt-2">
        <Link to="/fees" className="underline">
          {t('allFees')}
        </Link>
      </p>
      {!ready ? (
        <LoadState
          error={options.error ?? load.error ?? undefined}
          reload={() => {
            options.reload();
            void run();
          }}
        />
      ) : !first ? (
        <p className="mt-4">{t('nothingToPay')}</p>
      ) : open.some(
          ({ currency, studentId }) => currency !== first.currency || studentId !== first.studentId,
        ) ? (
        <p className="mt-4">{t('error.invoices_differ')}</p>
      ) : (
        <Ways options={options.data!} invoices={open} />
      )}
    </Page>
  );
}

function Ways({ options, invoices }: { options: PaymentOptions; invoices: InvoiceDetail[] }) {
  const { t } = useTranslation();
  const money = useMoney();
  const { currency } = invoices[0]!;
  const due = invoices.reduce((sum, invoice) => sum + invoice.due, 0);
  const online = options.online.filter(({ currencies }) => currencies.includes(currency));
  return (
    <>
      <Card>
        <ul>
          {invoices.map((invoice) => (
            <li key={invoice.id} className="flex flex-wrap justify-between gap-x-4 py-1">
              <span className="min-w-0 break-words">
                <bdi>{invoice.number}</bdi> · <bdi>{invoice.title}</bdi>
              </span>
              <bdi className="tabular-nums">{money(invoice.due, currency)}</bdi>
            </li>
          ))}
        </ul>
        <p className="mt-2 flex justify-between gap-4 border-t border-slate-300 pt-2 text-lg font-semibold">
          <span>{t('total')}</span>
          <bdi className="tabular-nums">{money(due, currency)}</bdi>
        </p>
      </Card>
      {online.length > 0 && <Online invoices={invoices} due={due} services={online} />}
      {options.bankDetails && (
        <Transfer invoices={invoices} due={due} bankDetails={options.bankDetails} />
      )}
      {online.length === 0 && !options.bankDetails && (
        <Card>
          <p>{t('payAtOffice')}</p>
        </Card>
      )}
    </>
  );
}

function Online({
  invoices,
  due,
  services,
}: {
  invoices: InvoiceDetail[];
  due: number;
  services: PaymentOptions['online'];
}) {
  const { t, i18n } = useTranslation();
  const money = useMoney();
  const member = useMember();
  const words = (member?.user.displayName ?? '').split(' ');
  const [payer, setPayer] = useState({
    firstName: words[0] ?? '',
    lastName: words.slice(1).join(' '),
    email: member?.user.email ?? '',
    phone: '',
    address: '',
    city: '',
  });
  const [country, setCountry] = useState('');
  const [gateway, setGateway] = useState(services[0]!.gateway);
  const service = services.find((one) => one.gateway === gateway) ?? services[0]!;
  const { run, ...state } = useAction(async () => {
    const { url, fields } = await api<Checkout>('POST', '/learning/payments/checkout', {
      gateway: service.gateway,
      invoiceIds: invoices.map(({ id }) => id),
      payer: { ...payer, country: new Map(countries('en')).get(country) },
    });
    if (!fields) {
      location.assign(url);
      await new Promise((resolve) => setTimeout(resolve, 5000));
      return;
    }
    // This payment page takes a form, not a link.
    const form = document.createElement('form');
    form.method = 'POST';
    form.action = url;
    for (const [name, value] of Object.entries(fields)) {
      const input = document.createElement('input');
      input.type = 'hidden';
      input.name = name;
      input.value = value;
      form.append(input);
    }
    document.body.append(form);
    form.submit();
    // The browser is leaving. The button stays off until it has.
    await new Promise((resolve) => setTimeout(resolve, 5000));
  });
  const field = (key: keyof typeof payer, autoComplete: string, type = 'text') => (
    <Field
      label={t(`payer.${key}`)}
      type={type}
      autoComplete={autoComplete}
      value={payer[key]}
      onChange={(event) => setPayer({ ...payer, [key]: event.target.value })}
      required
      maxLength={key === 'phone' ? 30 : key === 'email' || key === 'address' ? 200 : 100}
    />
  );
  return (
    <Card title={t('payOnline')}>
      <p className="text-slate-700">{t('payOnlineHint', { name: service.name })}</p>
      {services.length > 1 && (
        <Select
          label={t('paymentService')}
          value={service.gateway}
          onChange={(event) => setGateway(event.target.value)}
        >
          {services.map((one) => (
            <option key={one.gateway} value={one.gateway}>
              {one.name}
            </option>
          ))}
        </Select>
      )}
      {service.sandbox && (
        <p className="mt-3 rounded border border-amber-400 bg-amber-50 p-3">{t('sandboxHint')}</p>
      )}
      <Form
        onSubmit={() => void run()}
        submit={t('payAmount', { amount: money(due, invoices[0]!.currency) })}
        {...state}
      >
        <div className="grid gap-x-4 sm:grid-cols-2">
          {field('firstName', 'given-name')}
          {field('lastName', 'family-name')}
          {field('email', 'email', 'email')}
          {field('phone', 'tel', 'tel')}
          {field('address', 'street-address')}
          {field('city', 'address-level2')}
        </div>
        <div lang={i18n.language}>
          <CountrySelect value={country} onChange={setCountry} />
        </div>
      </Form>
    </Card>
  );
}

function Transfer({
  invoices,
  due,
  bankDetails,
}: {
  invoices: InvoiceDetail[];
  due: number;
  bankDetails: string;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { currency } = invoices[0]!;
  const [amount, setAmount] = useState(toDecimal(due, currency));
  const [paidOn, setPaidOn] = useState(today());
  const [reference, setReference] = useState('');
  const [file, setFile] = useState<File>();
  // Kept, so that a failed upload does not send the payment a second time.
  const [sent, setSent] = useState<string>();
  const { run, ...state } = useAction(async () => {
    if (!file) throw new ApiError('file_kind');
    let id = sent;
    if (!id) {
      ({ id } = await api<PaymentDetail>('POST', '/learning/payments/slips', {
        invoiceIds: invoices.map((invoice) => invoice.id),
        amount: readAmount(amount, currency),
        paidOn,
        reference,
      }));
      setSent(id);
    }
    await uploadFile(`/learning/payments/${id}`, file, () => undefined);
    await navigate(`/fees/payments/${id}`, { replace: true });
  });
  return (
    <Card title={t('payByBank')}>
      <p dir="auto" className="rounded bg-slate-100 p-3 break-words whitespace-pre-line">
        {bankDetails}
      </p>
      <p className="mt-3 text-slate-700">{t('payByBankHint')}</p>
      <Form onSubmit={() => void run()} submit={t('sendSlip')} {...state}>
        <AmountField
          label={t('sentAmount')}
          currency={currency}
          value={amount}
          onChange={setAmount}
          required
        />
        <Field
          label={t('sentOn')}
          type="date"
          value={paidOn}
          onChange={(event) => setPaidOn(event.target.value)}
          required
        />
        <Field
          label={t('reference')}
          value={reference}
          onChange={(event) => setReference(event.target.value)}
          maxLength={200}
        />
        <Field
          label={t('bankSlip')}
          hint={t('bankSlipHint')}
          type="file"
          accept={Object.keys(FILE_TYPES)
            .map((ending) => `.${ending}`)
            .join()}
          onChange={(event) => setFile(event.target.files?.[0])}
          required
        />
      </Form>
    </Card>
  );
}
