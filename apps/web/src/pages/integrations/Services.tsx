import type { ConnectStart, Integration, IntegrationList } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { api } from '../../api';
import { IntegrationMenu, useLocalText } from '../../components/IntegrationMenu';
import {
  Button,
  Card,
  Checkbox,
  ConfirmButton,
  CopyBox,
  ErrorMessage,
  Field,
  Form,
  LoadState,
  Page,
  Select,
  Success,
} from '../../components/ui';
import { useAction, useLoad } from '../../hooks';
import { textFor } from '../../i18n';

export default function Services() {
  const { t } = useTranslation();
  const { data, error, reload, setData } = useLoad<IntegrationList>('/integrations');
  return (
    <Page title={t('integrations')}>
      <IntegrationMenu />
      <ConnectionResult />
      {data ? (
        <>
          <p className="mt-4 max-w-2xl text-slate-700">{t('servicesHint')}</p>
          {data.items.map((item) => (
            <Service
              key={item.key}
              service={item}
              onChange={(changed) =>
                setData({ items: data.items.map((one) => (one.key === item.key ? changed : one)) })
              }
              reload={reload}
            />
          ))}
        </>
      ) : (
        <LoadState error={error} reload={reload} />
      )}
    </Page>
  );
}

/** The person comes back from the page of the other service. */
function ConnectionResult() {
  const { t } = useTranslation();
  const [query] = useSearchParams();
  const outcome = query.get('connection');
  if (!outcome) return null;
  if (outcome === 'connected') {
    return (
      <div className="max-w-2xl">
        <Success>{t('serviceConnected')}</Success>
      </div>
    );
  }
  return (
    <p
      role="alert"
      className="mt-4 max-w-2xl rounded border border-red-300 bg-red-50 p-3 text-red-900"
    >
      {outcome === 'refused'
        ? t('connectionRefused')
        : textFor('error', outcome, 'error.service_failed')}
    </p>
  );
}

function Service({
  service,
  onChange,
  reload,
}: {
  service: Integration;
  onChange: (service: Integration) => void;
  reload: () => void;
}) {
  const { t } = useTranslation();
  const text = useLocalText();
  const [open, setOpen] = useState(false);
  const { name, enabled, connection } = service;
  return (
    <Card title={name}>
      <p className="text-slate-700">{text(service.description)}</p>
      <p className="mt-2 font-medium">
        {enabled ? t('serviceOn') : t('serviceOff')}
        {connection?.connected && connection.account && (
          <>
            {' · '}
            <bdi className="break-all">{connection.account}</bdi>
          </>
        )}
      </p>
      <div className="mt-3">
        <Button aria-expanded={open} onClick={() => setOpen(!open)}>
          {t('setUp')}
          <span className="sr-only">: {name}</span>
        </Button>
      </div>
      {open && <Settings service={service} onChange={onChange} reload={reload} />}
    </Card>
  );
}

function Settings({
  service,
  onChange,
  reload,
}: {
  service: Integration;
  onChange: (service: Integration) => void;
  reload: () => void;
}) {
  const { t } = useTranslation();
  const text = useLocalText();
  const { key, name, fields, connection, savedSecrets } = service;
  const [values, setValues] = useState<Record<string, string | boolean>>(() =>
    Object.fromEntries(
      fields.map((field) => [
        field.key,
        service.settings[field.key] ||
          (field.type === 'toggle' ? false : (field.options[0]?.value ?? '')),
      ]),
    ),
  );
  const [enabled, setEnabled] = useState(service.enabled);
  const [done, setDone] = useState(false);
  // It can only be turned on after somebody signed in there.
  const first = connection !== null && !connection.connected;
  const save = useAction(async () => {
    const saved = await api<Integration>('PUT', `/integrations/${key}`, {
      enabled: enabled && !first,
      settings: values,
    });
    for (const field of fields) {
      if (field.type === 'secret') setValues((old) => ({ ...old, [field.key]: '' }));
    }
    setEnabled(saved.enabled);
    onChange(saved);
    setDone(true);
  });
  const connect = useAction(async () => {
    const { url } = await api<ConnectStart>('POST', `/integrations/${key}/connection`);
    location.assign(url);
  });
  const disconnect = useAction(async () => {
    await api('DELETE', `/integrations/${key}/connection`);
    setEnabled(false);
    reload();
  });
  const change = (part: Record<string, string | boolean>) => {
    setDone(false);
    setValues({ ...values, ...part });
  };
  const complete = fields.every(
    (field) =>
      !field.required || service.settings[field.key] || service.savedSecrets.includes(field.key),
  );
  return (
    <div className="mt-4 border-t border-slate-200 pt-4">
      {service.plugin && <p className="text-sm text-slate-600">{t('fromPlugin')}</p>}
      {text(service.dataNotice) && (
        <p className="mt-2 rounded border border-amber-400 bg-amber-50 p-3">
          <span className="font-medium">{t('yourData')}</span> {text(service.dataNotice)}
        </p>
      )}
      {service.helpUrl && (
        <p className="mt-3">
          <a href={service.helpUrl} target="_blank" rel="noreferrer" className="underline">
            {t('howToSetUp', { name })}
          </a>
        </p>
      )}
      {connection && (
        <>
          <p className="mt-3">{t('returnAddressHint')}</p>
          <CopyBox label={t('returnAddress')} text={connection.redirectUrl} />
        </>
      )}
      <Form onSubmit={() => void save.run()} submit={t('save')} busy={save.busy} error={save.error}>
        {fields.map((field) => {
          const label = text(field.label);
          const hint = text(field.hint);
          const value = values[field.key];
          if (field.type === 'toggle') {
            return (
              <div key={field.key} className="mt-3">
                <Checkbox
                  label={label}
                  checked={value === true}
                  onChange={({ target }) => change({ [field.key]: target.checked })}
                />
                {hint && <p className="text-sm text-slate-600">{hint}</p>}
              </div>
            );
          }
          if (field.type === 'choice') {
            return (
              <Select
                key={field.key}
                label={label}
                value={String(value)}
                onChange={({ target }) => change({ [field.key]: target.value })}
              >
                {field.options.map((option) => (
                  <option key={option.value} value={option.value}>
                    {text(option.label)}
                  </option>
                ))}
              </Select>
            );
          }
          const kept = savedSecrets.includes(field.key);
          const help = [hint, kept && t('secretKept')].filter(Boolean).join(' ');
          return (
            <Field
              key={field.key}
              label={label}
              {...(help && { hint: help })}
              type={field.type === 'secret' ? 'password' : 'text'}
              autoComplete="off"
              dir="ltr"
              maxLength={4000}
              value={String(value)}
              onChange={({ target }) => change({ [field.key]: target.value })}
              required={field.required && !kept}
            />
          );
        })}
        {!first && (
          <div className="mt-3">
            <Checkbox
              label={t('useService', { name })}
              checked={enabled}
              onChange={({ target }) => {
                setDone(false);
                setEnabled(target.checked);
              }}
            />
          </div>
        )}
      </Form>
      <Success>{done && t(first ? 'savedNowConnect' : 'saved')}</Success>
      {connection && complete && (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button
            kind={first ? 'main' : 'plain'}
            disabled={connect.busy}
            onClick={() => void connect.run()}
          >
            {first ? t('connectService', { name }) : t('connectAgain')}
          </Button>
          {connection.connected && (
            <ConfirmButton
              label={t('disconnect')}
              busy={disconnect.busy}
              onConfirm={() => void disconnect.run()}
            />
          )}
        </div>
      )}
      <ErrorMessage error={connect.error ?? disconnect.error} />
    </div>
  );
}
