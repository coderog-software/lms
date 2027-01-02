import type { CardPage, Payer } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAction } from '../hooks';
import { countries } from '../intl';
import { useMember } from '../session';
import { CountrySelect } from './choices';
import { Field, Form } from './ui';

/** Asks what a payment service wants to know about the payer, and then goes to its page. */
export function PayerForm({
  sandbox,
  submit,
  open,
}: {
  sandbox: boolean;
  submit: string;
  open: (payer: Payer) => Promise<CardPage>;
}) {
  const { t, i18n } = useTranslation();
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
  const { run, ...state } = useAction(async () => {
    const { url, fields } = await open({
      ...payer,
      country: new Map(countries('en')).get(country) ?? '',
    });
    if (fields) sendForm(url, fields);
    else location.assign(url);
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
    <>
      {sandbox && (
        <p className="mt-3 rounded border border-amber-400 bg-amber-50 p-3">{t('sandboxHint')}</p>
      )}
      <Form onSubmit={() => void run()} submit={submit} {...state}>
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
    </>
  );
}

/** This payment page takes a form, not a link. */
function sendForm(url: string, fields: Record<string, string>) {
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
}
