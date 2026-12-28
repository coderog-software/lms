import type { SecuritySettings } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { Card, Checkbox, Form, LoadState, Page, Success } from '../components/ui';
import { useAction, useLoad } from '../hooks';
import { useSession } from '../session';

export default function Security() {
  const { t } = useTranslation();
  const { refresh } = useSession();
  const { data, error, reload, setData } = useLoad<SecuritySettings>('/security-settings');
  const [done, setDone] = useState(false);
  const { run, ...state } = useAction(async () => {
    setDone(false);
    await api('PUT', '/security-settings', data);
    setDone(true);
    // The person who turned the rule on may now need to set up two-factor login too.
    await refresh();
  });
  return (
    <Page title={t('security')}>
      {!data ? (
        <LoadState error={error} reload={reload} />
      ) : (
        <Card>
          <Form onSubmit={() => void run()} submit={t('save')} {...state}>
            <Checkbox
              label={t('requireTwoFactor')}
              checked={data.staffTwoFactorRequired}
              onChange={(event) => setData({ staffTwoFactorRequired: event.target.checked })}
            />
            <p className="text-sm text-slate-600">{t('requireTwoFactorHint')}</p>
          </Form>
          <Success>{done && t('saved')}</Success>
        </Card>
      )}
    </Page>
  );
}
