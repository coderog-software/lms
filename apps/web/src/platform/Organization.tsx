import { DELETION_DAYS, type OrganizationDetail } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';
import { api } from '../api';
import {
  Card,
  ConfirmButton,
  Details,
  ErrorMessage,
  Field,
  Form,
  LoadState,
  Page,
  Totals,
} from '../components/ui';
import { SubscriptionCard } from './SubscriptionCard';
import { useAction, useDateTime, useLoad } from '../hooks';
import { useAdmin } from '../session';

export default function Organization() {
  const { t } = useTranslation();
  const dateTime = useDateTime();
  const admin = useAdmin();
  const { id = '' } = useParams();
  const { data, error, reload, setData } = useLoad<OrganizationDetail>(`/organizations/${id}`);
  if (!data) {
    return (
      <Page key="loading" title={t('organizations')}>
        <LoadState error={error} reload={reload} />
      </Page>
    );
  }
  const { usage } = data;
  return (
    <Page key="ready" title={data.name}>
      <Totals
        items={[
          [t('activePeople'), usage.activePeople],
          [t('invitedPeople'), usage.invitedPeople],
          [t('places'), usage.branches],
        ]}
      />
      <Card>
        <Details
          items={[
            [t('status'), t(`status.${data.status}`)],
            ...(data.statusNote ? [[t('note'), data.statusNote] as [string, string]] : []),
            [t('organizationType'), t(`type.${data.type}`)],
            [
              t('siteAddress'),
              <a key="url" href={data.url} dir="ltr" className="break-all underline">
                {new URL(data.url).host}
              </a>,
            ],
            ...data.domains.map(({ hostname, verified }): [string, string] => [
              t('ownDomain'),
              `${hostname} (${verified ? t('verified') : t('notVerified')})`,
            ]),
            ...(data.deletionAt
              ? [[t('willBeDeleted'), dateTime(data.deletionAt)] as [string, string]]
              : []),
            [t('created'), dateTime(data.createdAt)],
            [t('lastSignIn'), usage.lastLoginAt ? dateTime(usage.lastLoginAt) : t('never')],
          ]}
        />
      </Card>
      <SubscriptionCard organizationId={id} />
      <Status key={data.status} organization={data} onChange={setData} />
      {admin?.role === 'super_admin' && (data.deletionAt || data.status === 'suspended') && (
        <Deletion organization={data} onChange={setData} />
      )}
    </Page>
  );
}

function Status({
  organization,
  onChange,
}: {
  organization: OrganizationDetail;
  onChange: (organization: OrganizationDetail) => void;
}) {
  const { t } = useTranslation();
  const [note, setNote] = useState('');
  const suspended = organization.status === 'suspended';
  const change = useAction(async () => {
    const input = { status: suspended ? 'active' : 'suspended', note };
    onChange(
      await api<OrganizationDetail>('PUT', `/organizations/${organization.id}/status`, input),
    );
  });
  return (
    <Card title={suspended ? t('reopen') : t('suspend')}>
      <p>{suspended ? t('reopenHint') : t('suspendHint')}</p>
      {!suspended && (
        <Field
          label={t('note')}
          hint={t('noteHint')}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          maxLength={500}
        />
      )}
      <div className="mt-4">
        <ConfirmButton
          label={suspended ? t('reopen') : t('suspend')}
          busy={change.busy}
          onConfirm={() => void change.run()}
        />
      </div>
      <ErrorMessage error={change.error} />
    </Card>
  );
}

function Deletion({
  organization,
  onChange,
}: {
  organization: OrganizationDetail;
  onChange: (organization: OrganizationDetail) => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const path = `/organizations/${organization.id}/deletion`;
  const plan = useAction(async () => {
    onChange(await api<OrganizationDetail>('POST', path, { name }));
    setName('');
  });
  const cancel = useAction(async () => onChange(await api<OrganizationDetail>('DELETE', path)));
  return (
    <Card title={t('deleteOrganization')}>
      {organization.deletionAt ? (
        <>
          <ConfirmButton
            label={t('keepOrganization')}
            busy={cancel.busy}
            onConfirm={() => void cancel.run()}
          />
          <ErrorMessage error={cancel.error} />
        </>
      ) : (
        <>
          <p>{t('platformDeleteHint', { days: DELETION_DAYS })}</p>
          <Form
            onSubmit={() => void plan.run()}
            submit={t('deleteOrganization')}
            busy={plan.busy}
            error={plan.error}
          >
            <Field
              label={t('typeName', { name: organization.name })}
              value={name}
              onChange={(event) => setName(event.target.value)}
              autoComplete="off"
              required
            />
          </Form>
        </>
      )}
    </Card>
  );
}
