import type { OrganizationDetail } from '@coderog/contracts';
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
  LoadState,
  Page,
  Totals,
} from '../components/ui';
import { SubscriptionCard } from './SubscriptionCard';
import { useAction, useDateTime, useLoad } from '../hooks';

export default function Organization() {
  const { t } = useTranslation();
  const dateTime = useDateTime();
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
            [t('created'), dateTime(data.createdAt)],
            [t('lastSignIn'), usage.lastLoginAt ? dateTime(usage.lastLoginAt) : t('never')],
          ]}
        />
      </Card>
      <SubscriptionCard organizationId={id} />
      <Status key={data.status} organization={data} onChange={setData} />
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
