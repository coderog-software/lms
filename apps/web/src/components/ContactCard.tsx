import type { Contact } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { useAction, useLoad } from '../hooks';
import { Card, Checkbox, Field, Form, LoadState, Success } from './ui';

/** How one person hears from the organization: my own choice, or that of someone I manage. */
export function ContactCard({ path, ofOther = false }: { path: string; ofOther?: boolean }) {
  const { t } = useTranslation();
  const { data, error, reload } = useLoad<Contact>(path);
  return (
    <Card title={t('news')}>
      {data ? (
        <Choices path={path} initial={data} ofOther={ofOther} />
      ) : (
        <LoadState error={error} reload={reload} />
      )}
    </Card>
  );
}

function Choices({ path, initial, ofOther }: { path: string; initial: Contact; ofOther: boolean }) {
  const { t } = useTranslation();
  const [values, setValues] = useState(initial);
  const [done, setDone] = useState(false);
  const change = (part: Partial<Contact>) => {
    setDone(false);
    setValues({ ...values, ...part });
  };
  const { run, ...state } = useAction(async () => {
    const { phone, email, sms, whatsapp } = values;
    const chosen = {
      phone,
      email,
      sms: Boolean(phone) && sms,
      whatsapp: Boolean(phone) && whatsapp,
    };
    setValues(await api<Contact>('PUT', path, chosen));
    setDone(true);
  });
  const { available } = initial;
  const byPhone = available.includes('sms') || available.includes('whatsapp');
  if (available.length === 0) return <p>{t('noChannels')}</p>;
  return (
    <>
      <p className="text-slate-700">{t(ofOther ? 'newsHintOther' : 'newsHint')}</p>
      <Form onSubmit={() => void run()} submit={t('save')} {...state}>
        {byPhone && (
          <Field
            label={t('mobileNumber')}
            hint={t('mobileNumberHint')}
            type="tel"
            dir="ltr"
            autoComplete={ofOther ? 'off' : 'tel'}
            pattern="\s*(\+|00)[0-9\s().\-]{7,24}"
            value={values.phone ?? ''}
            onChange={(event) => change({ phone: event.target.value || null })}
          />
        )}
        <fieldset className="mt-4">
          <legend className="font-medium">{t('newsBy')}</legend>
          {available.map((channel) => (
            <Checkbox
              key={channel}
              label={t(`channel.${channel}`)}
              checked={values[channel] && (channel === 'email' || Boolean(values.phone))}
              disabled={channel !== 'email' && !values.phone}
              onChange={({ target }) => change({ [channel]: target.checked })}
            />
          ))}
        </fieldset>
      </Form>
      <Success>{done && t('saved')}</Success>
    </>
  );
}
