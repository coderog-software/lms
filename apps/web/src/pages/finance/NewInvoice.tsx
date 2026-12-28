import type { InvoiceDetail, StudentAccount } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router';
import { api } from '../../api';
import { CurrencySelect } from '../../components/choices';
import { AmountField, PercentField, readAmount, readPercent, today } from '../../components/money';
import { Button, Card, Field, Form, LoadState, Page, TextArea } from '../../components/ui';
import { useAction, useLoad } from '../../hooks';

export default function NewInvoice() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const { data, error, reload } = useLoad<StudentAccount>(`/finance/students/${id}`);
  return (
    <Page key={data ? 'ready' : 'loading'} title={t('addInvoice')}>
      {data ? <InvoiceForm student={data} /> : <LoadState error={error} reload={reload} />}
    </Page>
  );
}

const EMPTY = { text: '', quantity: '1', amount: '' };

function InvoiceForm({ student }: { student: StudentAccount }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [currency, setCurrency] = useState(student.currency);
  const [dueOn, setDueOn] = useState(today(14));
  const [taxRate, setTaxRate] = useState('0');
  const [note, setNote] = useState('');
  const [lines, setLines] = useState([EMPTY]);
  const { run, ...state } = useAction(async () => {
    const invoice = await api<InvoiceDetail>('POST', '/invoices', {
      studentId: student.id,
      currency,
      dueOn,
      taxRate: readPercent(taxRate),
      note,
      lines: lines.map(({ text, quantity, amount }) => ({
        text,
        quantity: Number(quantity),
        unitAmount: readAmount(amount, currency),
      })),
    });
    await navigate(`/finance/invoices/${invoice.id}`, { replace: true });
  });
  const change = (index: number, part: Partial<typeof EMPTY>) =>
    setLines(lines.map((line, at) => (at === index ? { ...line, ...part } : line)));
  return (
    <Card>
      <p>
        {t('invoiceFor')}: <bdi className="font-semibold">{student.displayName}</bdi>
      </p>
      <Form onSubmit={() => void run()} submit={t('createInvoice')} {...state}>
        <CurrencySelect value={currency} onChange={setCurrency} />
        {lines.map((line, index) => (
          <fieldset key={index} className="mt-5 rounded border border-slate-300 p-4">
            <legend className="px-1 font-medium">{t('invoiceLine', { number: index + 1 })}</legend>
            <Field
              label={t('description')}
              value={line.text}
              onChange={(event) => change(index, { text: event.target.value })}
              required
              maxLength={300}
            />
            <div className="grid gap-x-4 sm:grid-cols-2">
              <Field
                label={t('quantity')}
                type="number"
                min={1}
                max={1000}
                value={line.quantity}
                onChange={(event) => change(index, { quantity: event.target.value })}
                required
              />
              <AmountField
                label={t('priceOfOne')}
                currency={currency}
                value={line.amount}
                onChange={(amount) => change(index, { amount })}
                required
              />
            </div>
            {lines.length > 1 && (
              <div className="mt-3">
                <Button onClick={() => setLines(lines.filter((_, at) => at !== index))}>
                  {t('removeLine', { number: index + 1 })}
                </Button>
              </div>
            )}
          </fieldset>
        ))}
        {lines.length < 30 && (
          <div className="mt-3">
            <Button onClick={() => setLines([...lines, EMPTY])}>{t('addLine')}</Button>
          </div>
        )}
        <PercentField label={t('tax')} value={taxRate} onChange={setTaxRate} required />
        <Field
          label={t('dueOn')}
          type="date"
          value={dueOn}
          onChange={(event) => setDueOn(event.target.value)}
          required
        />
        <TextArea
          label={t('noteOnInvoice')}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          rows={3}
          maxLength={500}
        />
      </Form>
    </Card>
  );
}
