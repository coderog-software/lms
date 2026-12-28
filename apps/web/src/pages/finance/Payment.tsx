import type { Invoice, PaymentDetail } from '@coderog/contracts';
import { toDecimal } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { api } from '../../api';
import { AmountField, readAmount, useMoney } from '../../components/money';
import { PaymentFacts } from '../../components/PaymentFacts';
import {
  Button,
  Card,
  Checkbox,
  ErrorMessage,
  Field,
  Form,
  LoadState,
  Page,
} from '../../components/ui';
import { useAction, useLoad } from '../../hooks';

/** A payment for the office. */
export default function Payment() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const { data, error, reload, setData } = useLoad<PaymentDetail>(`/payments/${id}`);
  if (!data) {
    return (
      <Page key="loading" title={t('payment')}>
        <LoadState error={error} reload={reload} />
      </Page>
    );
  }
  const props = { payment: data, onChange: setData };
  return (
    <Page key="ready" title={[t('payment'), data.number].filter(Boolean).join(' ')}>
      <p className="mt-2 print:hidden">
        <Link to={`/finance/students/${data.studentId}`} className="underline">
          {t('accountOf', { name: data.studentName })}
        </Link>
      </p>
      <PaymentFacts payment={data} invoicePath="/finance/invoices" />
      {data.canManage && (
        <div className="print:hidden">
          {data.status === 'review' && <Check {...props} />}
          {data.available > 0 && <UseCredit key={`use${data.available}`} {...props} />}
          {data.status === 'succeeded' && data.refunded < data.amount && (
            <Refund key={`refund${data.refunded}`} {...props} />
          )}
        </div>
      )}
    </Page>
  );
}

interface Props {
  payment: PaymentDetail;
  onChange: (payment: PaymentDetail) => void;
}

function Check({ payment, onChange }: Props) {
  const { t } = useTranslation();
  const [amount, setAmount] = useState(toDecimal(payment.amount, payment.currency));
  const [reason, setReason] = useState('');
  const approve = useAction(async () => {
    const input = { amount: readAmount(amount, payment.currency) };
    onChange(await api<PaymentDetail>('POST', `/payments/${payment.id}/approve`, input));
  });
  const reject = useAction(async () => {
    onChange(await api<PaymentDetail>('POST', `/payments/${payment.id}/reject`, { reason }));
  });
  return (
    <>
      <Card title={t('approveSlip')}>
        <p className="text-slate-700">{t('approveSlipHint')}</p>
        <Form
          onSubmit={() => void approve.run()}
          submit={t('approveSlip')}
          busy={approve.busy}
          error={approve.error}
        >
          <AmountField
            label={t('arrivedAmount')}
            currency={payment.currency}
            value={amount}
            onChange={setAmount}
            required
          />
        </Form>
      </Card>
      <Card title={t('rejectSlip')}>
        <Form
          onSubmit={() => void reject.run()}
          submit={t('rejectSlip')}
          busy={reject.busy}
          error={reject.error}
        >
          <Field
            label={t('rejectReason')}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            required
            maxLength={300}
          />
        </Form>
      </Card>
    </>
  );
}

/** Money that is left can pay another invoice of the same student. */
function UseCredit({ payment, onChange }: Props) {
  const { t } = useTranslation();
  const money = useMoney();
  const { data, error, reload } = useLoad<{ items: Invoice[] }>(
    `/invoices?studentId=${payment.studentId}&show=open&limit=100`,
  );
  const use = useAction(async (invoiceId: string) => {
    onChange(
      await api<PaymentDetail>('POST', `/payments/${payment.id}/allocations`, { invoiceId }),
    );
  });
  const fitting = data?.items.filter(({ currency }) => currency === payment.currency);
  return (
    <Card title={t('useCredit')}>
      <p className="text-slate-700">{t('creditHint')}</p>
      {!fitting ? (
        <LoadState error={error} reload={reload} />
      ) : fitting.length === 0 ? (
        <p className="mt-3">{t('noOpenInvoices')}</p>
      ) : (
        <ul className="mt-3 divide-y divide-slate-200">
          {fitting.map((invoice) => (
            <li key={invoice.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="min-w-0 break-words">
                <bdi>{invoice.title}</bdi> · <bdi>{money(invoice.due, invoice.currency)}</bdi>
              </span>
              <Button disabled={use.busy} onClick={() => void use.run(invoice.id)}>
                {t('payInvoice', { number: invoice.number })}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <ErrorMessage error={use.error} />
    </Card>
  );
}

function Refund({ payment, onChange }: Props) {
  const { t } = useTranslation();
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [owesAgain, setOwesAgain] = useState(false);
  const { run, ...state } = useAction(async () => {
    onChange(
      await api<PaymentDetail>('POST', `/payments/${payment.id}/refunds`, {
        amount: readAmount(amount, payment.currency),
        reason,
        owesAgain,
      }),
    );
  });
  return (
    <Card title={t('recordRefund')}>
      <p className="text-slate-700">
        {t(payment.method === 'online' ? 'refundOnlineHint' : 'refundHint')}
      </p>
      <Form onSubmit={() => void run()} submit={t('recordRefund')} {...state}>
        <AmountField
          label={t('amount')}
          currency={payment.currency}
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
        <div className="mt-3">
          <Checkbox
            label={t('owesAgain')}
            checked={owesAgain}
            onChange={(event) => setOwesAgain(event.target.checked)}
          />
        </div>
      </Form>
    </Card>
  );
}
