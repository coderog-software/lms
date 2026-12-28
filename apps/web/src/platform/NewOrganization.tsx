import type { NewOrganizationResult } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { api } from '../api';
import { Card, CopyBox, Form, Page, Success } from '../components/ui';
import { useAction, useDateTime } from '../hooks';
import { OrganizationFields, useNewOrganization } from './OrganizationFields';
import { refuseReserved } from './slug';

export default function NewOrganization() {
  const { t } = useTranslation();
  const dateTime = useDateTime();
  const [values, setValues] = useNewOrganization();
  const [created, setCreated] = useState<NewOrganizationResult | null>(null);
  const { run, ...state } = useAction(async () => {
    refuseReserved(values.slug);
    setCreated(await api<NewOrganizationResult>('POST', '/organizations', values));
  });
  if (created) {
    const { organization, accessLink } = created;
    return (
      <Page key="done" title={t('personAdded', { name: organization.name })}>
        <Card>
          {accessLink ? (
            <>
              <p>{t('handOverLink', { time: dateTime(accessLink.expiresAt) })}</p>
              <CopyBox label={t('oneTimeLink')} text={accessLink.url} />
            </>
          ) : (
            <Success>{t('invitationSent', { email: values.ownerEmail })}</Success>
          )}
          <p className="mt-5">
            <Link to={`/organizations/${organization.id}`} className="py-2 underline">
              {organization.name}
            </Link>
          </p>
        </Card>
      </Page>
    );
  }
  return (
    <Page key="form" title={t('addOrganization')}>
      <Card>
        <Form onSubmit={() => void run()} submit={t('addOrganization')} {...state}>
          <OrganizationFields own={false} values={values} onChange={setValues} />
        </Form>
      </Card>
    </Page>
  );
}
