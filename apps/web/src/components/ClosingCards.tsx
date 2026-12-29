import {
  type Closing,
  type DataExportLink,
  DELETION_DAYS,
  type DeletionRequest,
} from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { useAction, useDateTime, useLoad } from '../hooks';
import { useSite } from '../session';
import { ConfirmButton, Card, ErrorMessage, Field, Form, LoadState, Success } from './ui';

/** For the owner: taking all data out, and deleting the organization. */
export function ClosingCards() {
  const { data, error, reload, setData } = useLoad<Closing>('/organization/deletion');
  if (!data) return <LoadState error={error} reload={reload} />;
  return (
    <>
      <ExportCard />
      {data.deletionAt ? (
        <PlannedDeletion at={data.deletionAt} onChange={setData} />
      ) : (
        data.canDelete && <DeleteCard onChange={setData} />
      )}
    </>
  );
}

function ExportCard() {
  const { t } = useTranslation();
  const [password, setPassword] = useState('');
  const [started, setStarted] = useState(false);
  const { run, ...state } = useAction(async () => {
    setStarted(false);
    const { url } = await api<DataExportLink>('POST', '/organization/export', { password });
    // The browser saves it while it arrives. It can be far larger than the memory of a phone.
    location.assign(url);
    setPassword('');
    setStarted(true);
  });
  return (
    <Card title={t('exportAll')}>
      <p>{t('exportAllHint')}</p>
      <Form onSubmit={() => void run()} submit={t('exportAllStart')} {...state}>
        <Password value={password} onChange={setPassword} />
      </Form>
      <Success>{started && t('exportAllStarted')}</Success>
    </Card>
  );
}

function DeleteCard({ onChange }: { onChange: (closing: Closing) => void }) {
  const { t } = useTranslation();
  const { site } = useSite();
  const [values, setValues] = useState<DeletionRequest>({ name: '', password: '' });
  const { run, ...state } = useAction(async () => {
    onChange(await api<Closing>('POST', '/organization/deletion', values));
  });
  return (
    <Card title={t('deleteOrganization')}>
      <p>{t('deleteOrganizationHint', { days: DELETION_DAYS })}</p>
      <Form onSubmit={() => void run()} submit={t('deleteOrganization')} {...state}>
        <Field
          label={t('typeName', { name: site.name })}
          value={values.name}
          onChange={(event) => setValues({ ...values, name: event.target.value })}
          autoComplete="off"
          required
        />
        <Password
          value={values.password}
          onChange={(password) => setValues({ ...values, password })}
        />
      </Form>
    </Card>
  );
}

function PlannedDeletion({ at, onChange }: { at: string; onChange: (closing: Closing) => void }) {
  const { t } = useTranslation();
  const dateTime = useDateTime();
  const cancel = useAction(async () => {
    onChange(await api<Closing>('DELETE', '/organization/deletion'));
  });
  return (
    <Card title={t('deleteOrganization')}>
      <p className="rounded border border-red-300 bg-red-50 p-3 text-red-900" role="status">
        {t('deletionPlanned', { time: dateTime(at) })}
      </p>
      <div className="mt-4">
        <ConfirmButton
          label={t('keepOrganization')}
          busy={cancel.busy}
          onConfirm={() => void cancel.run()}
        />
      </div>
      <ErrorMessage error={cancel.error} />
    </Card>
  );
}

function Password({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { t } = useTranslation();
  return (
    <Field
      label={t('currentPassword')}
      type="password"
      autoComplete="current-password"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      required
    />
  );
}
