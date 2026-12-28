import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { Card, Form, Page, Success } from '../components/ui';
import { useAction } from '../hooks';
import { OrganizationFields, useNewOrganization } from './OrganizationFields';
import { usePlatform } from './platform-site';
import { refuseReserved } from './slug';

/** The first page for visitors: open an organization. */
export function Landing() {
  const { t } = useTranslation();
  const { signupOpen, baseDomain } = usePlatform();
  const [values, setValues] = useNewOrganization();
  const [sentTo, setSentTo] = useState<string | null>(null);
  const { run, ...state } = useAction(async () => {
    refuseReserved(values.slug);
    await api('POST', '/signup', values);
    setSentTo(values.ownerEmail);
  });
  return (
    <Page first title={t('landingTitle')}>
      <p className="mt-3 max-w-prose text-slate-700">{t('landingIntro')}</p>
      <p className="mt-3 max-w-prose text-slate-700">
        {t('haveSite', { address: `name.${baseDomain}` })}
      </p>
      <Card title={t('openSite')}>
        {!signupOpen ? (
          <p>{t('signupClosed')}</p>
        ) : (
          !sentTo && (
            <Form onSubmit={() => void run()} submit={t('openSite')} {...state}>
              <OrganizationFields own values={values} onChange={setValues} />
            </Form>
          )
        )}
        <Success>{sentTo && t('signupSent', { email: sentTo })}</Success>
      </Card>
    </Page>
  );
}
