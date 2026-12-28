import type { InvoiceDetail, PaymentDetail } from '@coderog/contracts';
import { toDecimal } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { api } from '../../api';
import { CouponForm } from '../../components/CouponForm';
import { InvoicePaper } from '../../components/InvoicePaper';
import { AmountField, readAmount, today } from '../../components/money';
import {
  Card,
  ConfirmButton,
  ErrorMessage,
  Field,
  Form,
  LoadState,
  Page,
  Select,
} from '../../components/ui';
import { useAction, useLoad } from '../../hooks';

const METHODS = ['cash', 'bank', 'card', 'other'] as const;

/** An invoice for the office. */
export default function Invoice() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const { data, error, reload, setData } = useLoad<InvoiceDetail>(`/invoices/${id}`);
  if (!data) {
    return (
      <Page key="loading" title={t('invoice')}>
        <LoadState error={error} reload={reload} />
      </Page>
    );
  }
  const open = data.state === 'open';
  return (
    <Page key="ready" title={`${t('invoice')} ${data.number}`}>
      <p className="mt-2 print:hidden">
        <Link to={`/finance/students/${data.studentId}`} className="underline">
          {t('accountOf', { name: data.studentName })}
        </Link>
      </p>
      <InvoicePaper invoice={data} paymentPath="/finance/payments" />
      {data.canManage && (
        <div className="print:hidden">
          {open && <RecordPayment key={data.due} invoice={data} onChange={reload} />}
          {data.canUseCoupon && <CouponForm path={`/invoices/${id}`} onChange={setData} />}
          {open && <CreditForm key={`credit${data.due}`} invoice={data} onChange={setData} />}
          {data.state !== 'void' && data.paid === 0 && (
            <VoidForm invoice={data} onChange={setData} />
          )}
        </div>
      )}
    </Page>
  );
}

interface Props {
  invoice: InvoiceDetail;
  onChange: (invoice: InvoiceDetail) => void;
}

function RecordPayment({ invoice, onChange }: { invoice: InvoiceDetail; onChange: () => void }) {
  const { t } = useTranslation();
  const [method, setMethod] = useState<(typeof METHODS)[number]>('cash');
  const [amount, setAmount] = useState(toDecimal(invoice.due, invoice.currency));
  const [paidOn, setPaidOn] = useState(today());
  const [reference, setReference] = useState('');
  const { run, ...state } = useAction(async () => {
    await api<PaymentDetail>('POST', '/payments', {
      invoiceIds: [invoice.id],
      method,
      amount: readAmount(amount, invoice.currency),
      paidOn,
      reference,
    });
    onChange();
  });
  return (
    <Card title={t('recordPayment')}>
      <Form onSubmit={() => void run()} submit={t('recordPayment')} {...state}>
        <Select
          label={t('paymentMethod')}
          value={method}
          onChange={(event) => setMethod(event.target.value as typeof method)}
        >
          {METHODS.map((item) => (
            <option key={item} value={item}>
              {t(`method.${item}`)}
            </option>
          ))}
        </Select>
        <AmountField
          label={t('amount')}
          currency={invoice.currency}
          value={amount}
          onChange={setAmount}
          required
        />
        <Field
          label={t('receivedOn')}
          type="date"
          value={paidOn}
          onChange={(event) => setPaidOn(event.target.value)}
          required
        />
        <Field
          label={t('reference')}
          hint={t('referenceHint')}
          value={reference}
          onChange={(event) => setReference(event.target.value)}
          maxLength={200}
        />
      </Form>
    </Card>
  );
}

function CreditForm({ invoice, onChange }: Props) {
  const { t } = useTranslation();
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const { run, ...state } = useAction(async () => {
    onChange(
      await api<InvoiceDetail>('POST', `/invoices/${invoice.id}/credit`, {
        amount: readAmount(amount, invoice.currency),
        reason,
      }),
    );
  });
  return (
    <Card title={t('creditInvoice')}>
      <p className="text-slate-700">{t('creditInvoiceHint')}</p>
      <Form onSubmit={() => void run()} submit={t('creditInvoice')} {...state}>
        <AmountField
          label={t('amount')}
          currency={invoice.currency}
          value={amount}
          onChange={setAmount}
          required
        />
        <Field
          label={t('reasonForOffice')}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          required
          maxLength={300}
        />
      </Form>
    </Card>
  );
}

function VoidForm({ invoice, onChange }: Props) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  const cancel = useAction(async () => {
    onChange(await api<InvoiceDetail>('POST', `/invoices/${invoice.id}/void`, { reason }));
  });
  return (
    <Card title={t('voidInvoice')}>
      <p className="text-slate-700">{t('voidInvoiceHint')}</p>
      <Field
        label={t('reasonForOffice')}
        value={reason}
        onChange={(event) => setReason(event.target.value)}
        maxLength={300}
      />
      <div className="mt-4">
        <ConfirmButton
          label={t('voidInvoice')}
          busy={cancel.busy}
          onConfirm={() => void cancel.run()}
        />
      </div>
      <ErrorMessage error={cancel.error} />
    </Card>
  );
}
