import type { FinanceSettings, PayhereSettings } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api';
import { FinanceMenu, PercentField, percentText, readPercent } from '../../components/money';
import {
  Card,
  Checkbox,
  Field,
  Form,
  LoadState,
  Page,
  Success,
  TextArea,
} from '../../components/ui';
import { useAction, useLoad } from '../../hooks';

export default function Settings() {
  const { t } = useTranslation();
  const invoices = useLoad<FinanceSettings>('/finance/settings');
  const payhere = useLoad<PayhereSettings>('/finance/gateways/payhere');
  return (
    <Page title={t('financeSettings')}>
      <FinanceMenu />
      {invoices.data ? <Invoices initial={invoices.data} /> : <LoadState {...pick(invoices)} />}
      {payhere.data ? <Payhere initial={payhere.data} /> : <LoadState {...pick(payhere)} />}
    </Page>
  );
}
const pick = ({ error, reload }: Pick<ReturnType<typeof useLoad>, 'error' | 'reload'>) => ({
  error,
  reload,
});

function Invoices({ initial }: { initial: FinanceSettings }) {
  const { t } = useTranslation();
  const [values, setValues] = useState(initial);
  const [taxRate, setTaxRate] = useState(percentText(initial.taxRate));
  const [done, setDone] = useState(false);
  const change = (part: Partial<FinanceSettings>) => {
    setDone(false);
    setValues({ ...values, ...part });
  };
  const { run, ...state } = useAction(async () => {
    await api('PUT', '/finance/settings', { ...values, taxRate: readPercent(taxRate) });
    setDone(true);
  });
  return (
    <Card title={t('invoices')}>
      <Form onSubmit={() => void run()} submit={t('save')} {...state}>
        <TextArea
          label={t('invoiceDetails')}
          hint={t('invoiceDetailsHint')}
          value={values.invoiceDetails}
          onChange={(event) => change({ invoiceDetails: event.target.value })}
          rows={4}
          maxLength={1000}
        />
        <Field
          label={t('invoicePrefix')}
          hint={t('invoicePrefixHint')}
          value={values.invoicePrefix}
          onChange={(event) => change({ invoicePrefix: event.target.value })}
          dir="ltr"
          pattern="[A-Za-z0-9\/\-]{0,12}"
          maxLength={12}
        />
        <Field
          label={t('taxName')}
          hint={t('taxNameHint')}
          value={values.taxName}
          onChange={(event) => change({ taxName: event.target.value })}
          maxLength={50}
        />
        <PercentField
          label={t('usualTax')}
          value={taxRate}
          onChange={(value) => {
            setDone(false);
            setTaxRate(value);
          }}
          required
        />
        <TextArea
          label={t('bankDetails')}
          hint={t('bankDetailsHint')}
          value={values.bankDetails}
          onChange={(event) => change({ bankDetails: event.target.value })}
          rows={4}
          maxLength={1000}
        />
      </Form>
      <Success>{done && t('saved')}</Success>
    </Card>
  );
}

function Payhere({ initial }: { initial: PayhereSettings }) {
  const { t } = useTranslation();
  const [values, setValues] = useState(initial);
  const [secret, setSecret] = useState('');
  const [done, setDone] = useState(false);
  const change = (part: Partial<PayhereSettings>) => {
    setDone(false);
    setValues({ ...values, ...part });
  };
  const { run, ...state } = useAction(async () => {
    const { enabled, sandbox, merchantId } = values;
    setValues(
      await api<PayhereSettings>('PUT', '/finance/gateways/payhere', {
        enabled,
        sandbox,
        merchantId,
        ...(secret && { merchantSecret: secret }),
      }),
    );
    setSecret('');
    setDone(true);
  });
  return (
    <Card title={t('onlinePayment', { name: 'PayHere' })}>
      <p className="text-slate-700">{t('payhereHint', { domain: values.domain })}</p>
      <Form onSubmit={() => void run()} submit={t('save')} {...state}>
        <div className="mt-3">
          <Checkbox
            label={t('takeOnlinePayments')}
            checked={values.enabled}
            onChange={(event) => change({ enabled: event.target.checked })}
          />
          <Checkbox
            label={t('sandbox')}
            checked={values.sandbox}
            onChange={(event) => change({ sandbox: event.target.checked })}
          />
        </div>
        <Field
          label={t('merchantId')}
          value={values.merchantId}
          onChange={(event) => change({ merchantId: event.target.value })}
          inputMode="numeric"
          pattern="\d{1,20}"
          dir="ltr"
          autoComplete="off"
          required
        />
        <Field
          label={t('merchantSecret')}
          {...(values.hasSecret && { hint: t('secretKept') })}
          type="password"
          value={secret}
          onChange={(event) => {
            setDone(false);
            setSecret(event.target.value);
          }}
          dir="ltr"
          autoComplete="off"
          required={values.enabled && !values.hasSecret}
          maxLength={500}
        />
      </Form>
      <Success>{done && t('saved')}</Success>
    </Card>
  );
}
