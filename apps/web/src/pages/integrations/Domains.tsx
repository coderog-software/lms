import type { Domain, DomainCheck, DomainList } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api';
import { IntegrationMenu } from '../../components/IntegrationMenu';
import {
  Button,
  Card,
  ConfirmButton,
  Details,
  ErrorMessage,
  Field,
  Form,
  LoadState,
  Page,
  Success,
} from '../../components/ui';
import { useAction, useLoad } from '../../hooks';

export default function Domains() {
  const { t } = useTranslation();
  const { data, error, reload, setData } = useLoad<DomainList>('/domains');
  return (
    <Page title={t('webAddresses')}>
      <IntegrationMenu />
      <p className="mt-4 max-w-2xl text-slate-700">{t('webAddressesHint')}</p>
      {data ? (
        <>
          <Card title={t('yourAddress')}>
            <p dir="ltr" className="break-all rtl:text-right">
              {data.ownAddress}
            </p>
            <p className="mt-1 text-sm text-slate-600">{t('ownAddressHint')}</p>
            {data.items.some(({ primary }) => primary) && (
              <Prefer hostname={null} onChange={setData} />
            )}
          </Card>
          {data.items.map((domain) => (
            <DomainCard
              key={domain.hostname}
              domain={domain}
              ownAddress={data.ownAddress}
              onChange={setData}
              reload={reload}
            />
          ))}
          <NewDomain reload={reload} />
        </>
      ) : (
        <LoadState error={error} reload={reload} />
      )}
    </Page>
  );
}

function Prefer({
  hostname,
  onChange,
}: {
  hostname: string | null;
  onChange: (list: DomainList) => void;
}) {
  const { t } = useTranslation();
  const { run, busy, error } = useAction(async () =>
    onChange(await api<DomainList>('PUT', '/domains/preferred', { hostname })),
  );
  return (
    <div className="mt-3">
      <Button disabled={busy} onClick={() => void run()}>
        {t('useInMessages')}
      </Button>
      <ErrorMessage error={error} />
    </div>
  );
}

function DomainCard({
  domain,
  ownAddress,
  onChange,
  reload,
}: {
  domain: Domain;
  ownAddress: string;
  onChange: (list: DomainList) => void;
  reload: () => void;
}) {
  const { t } = useTranslation();
  const { hostname, verified, primary, proof } = domain;
  const [checked, setChecked] = useState<DomainCheck>();
  const check = useAction(async () => {
    setChecked(undefined);
    const result = await api<DomainCheck>('POST', `/domains/${hostname}/check`);
    setChecked(result);
    if (result.domain.verified !== verified) reload();
  });
  const remove = useAction(async () => {
    await api('DELETE', `/domains/${hostname}`);
    reload();
  });
  return (
    <Card>
      <h2 dir="ltr" className="text-lg font-semibold break-all rtl:text-right">
        {hostname}
      </h2>
      <p className="mt-1 font-medium">
        {t(verified ? 'domainVerified' : 'domainWaiting')}
        {primary && ` · ${t('usedInMessages')}`}
      </p>
      {!verified && (
        <>
          <p className="mt-3">{t('domainSteps')}</p>
          <ol className="mt-3 list-decimal space-y-4 ps-5">
            <li>
              <Record type="TXT" name={proof.name} value={proof.value} />
            </li>
            <li>
              <Record type="CNAME" name={hostname} value={ownAddress} />
              <p className="mt-1 text-sm text-slate-600">{t('cnameHint')}</p>
            </li>
          </ol>
        </>
      )}
      <div role="status">
        {checked && (
          <ul className="mt-4 rounded border border-slate-300 bg-slate-50 p-3">
            <li>{t(checked.proofFound ? 'proofFound' : 'proofMissing')}</li>
            <li>{t(checked.pointsHere ? 'pointsHere' : 'pointsElsewhere')}</li>
          </ul>
        )}
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button
          kind={verified ? 'plain' : 'main'}
          disabled={check.busy}
          onClick={() => void check.run()}
        >
          {t('checkDomain')}
        </Button>
        <ConfirmButton label={t('remove')} busy={remove.busy} onConfirm={() => void remove.run()} />
      </div>
      {verified && !primary && <Prefer hostname={hostname} onChange={onChange} />}
      <ErrorMessage error={check.error ?? remove.error} />
    </Card>
  );
}

function Record({ type, name, value }: { type: string; name: string; value: string }) {
  const { t } = useTranslation();
  const code = (text: string) => (
    <code dir="ltr" className="font-mono text-sm break-all">
      {text}
    </code>
  );
  return (
    <Details
      items={[
        [t('recordType'), code(type)],
        [t('name'), code(name)],
        [t('recordValue'), code(value)],
      ]}
    />
  );
}

function NewDomain({ reload }: { reload: () => void }) {
  const { t } = useTranslation();
  const [hostname, setHostname] = useState('');
  const [done, setDone] = useState(false);
  const { run, ...state } = useAction(async () => {
    setDone(false);
    await api<Domain>('POST', '/domains', { hostname });
    setHostname('');
    setDone(true);
    reload();
  });
  return (
    <Card title={t('addDomain')}>
      <Form onSubmit={() => void run()} submit={t('addDomain')} {...state}>
        <Field
          label={t('domainName')}
          hint={t('domainNameHint')}
          dir="ltr"
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
          pattern="\s*([A-Za-z0-9]([A-Za-z0-9\-]*[A-Za-z0-9])?\.)+[A-Za-z][A-Za-z0-9\-]+\s*"
          value={hostname}
          onChange={(event) => setHostname(event.target.value)}
          required
          maxLength={253}
        />
      </Form>
      <Success>{done && t('domainAdded')}</Success>
    </Card>
  );
}
