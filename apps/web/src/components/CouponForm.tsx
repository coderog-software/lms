import type { InvoiceDetail } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { useAction } from '../hooks';
import { Card, Field, Form } from './ui';

/** `path` is the address of the invoice, for the office or for the student. */
export function CouponForm({
  path,
  onChange,
}: {
  path: string;
  onChange: (invoice: InvoiceDetail) => void;
}) {
  const { t } = useTranslation();
  const [code, setCode] = useState('');
  const { run, ...state } = useAction(async () => {
    onChange(await api<InvoiceDetail>('POST', `${path}/coupon`, { code }));
  });
  return (
    <Card title={t('haveCoupon')}>
      <Form onSubmit={() => void run()} submit={t('useCoupon')} {...state}>
        <Field
          label={t('couponCode')}
          value={code}
          onChange={(event) => setCode(event.target.value)}
          dir="ltr"
          autoCapitalize="characters"
          autoComplete="off"
          required
          minLength={3}
          maxLength={30}
        />
      </Form>
    </Card>
  );
}
