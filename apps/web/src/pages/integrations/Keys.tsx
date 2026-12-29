import {
  type ApiKey,
  type ApiKeyList,
  type CreatedApiKey,
  NEVER_FOR_API_KEYS,
  type Permission,
  PERMISSIONS,
} from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api';
import { IntegrationMenu } from '../../components/IntegrationMenu';
import {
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
import { useAction, useDateTime, useLoad } from '../../hooks';
import { useCan } from '../../session';

export default function Keys() {
  const { t } = useTranslation();
  const { data, error, reload } = useLoad<ApiKeyList>('/api-keys');
  return (
    <Page title={t('apiKeys')}>
      <IntegrationMenu />
      <p className="mt-4 max-w-2xl text-slate-700">
        {t('apiKeysHint')}{' '}
        <a href="/api/docs" className="underline">
          {t('apiDescription')}
        </a>
      </p>
      <Card title={t('yourKeys')}>
        {!data ? (
          <LoadState error={error} reload={reload} />
        ) : data.items.length === 0 ? (
          <p>{t('noKeys')}</p>
        ) : (
          <ul className="divide-y divide-slate-200">
            {data.items.map((item) => (
              <Key key={item.id} item={item} reload={reload} />
            ))}
          </ul>
        )}
      </Card>
      <NewKey reload={reload} />
    </Page>
  );
}

function Key({ item, reload }: { item: ApiKey; reload: () => void }) {
  const { t } = useTranslation();
  const dateTime = useDateTime();
  const [now] = useState(Date.now);
  const remove = useAction(async () => {
    await api('DELETE', `/api-keys/${item.id}`);
    reload();
  });
  const expired = item.expiresAt !== null && Date.parse(item.expiresAt) <= now;
  return (
    <li className="py-3">
      <p className="font-medium break-words">
        <bdi>{item.name}</bdi> <bdi className="font-mono text-sm">{item.prefix}…</bdi>
      </p>
      <p className="text-sm text-slate-600">
        {item.permissions.map((permission) => t(`permission.${permission}`)).join(' · ')}
        {item.readOnly && ` · ${t('onlyReading')}`}
      </p>
      <p className="text-sm text-slate-600">
        {t('actsFor')} <bdi>{item.personName}</bdi> ·{' '}
        {item.lastUsedAt ? t('keyLastUsed', { time: dateTime(item.lastUsedAt) }) : t('neverUsed')} ·{' '}
        {item.expiresAt === null
          ? t('neverExpires')
          : t(expired ? 'expiredOn' : 'expiresOn', { time: dateTime(item.expiresAt) })}
      </p>
      <div className="mt-2">
        <ConfirmButton label={t('delete')} busy={remove.busy} onConfirm={() => void remove.run()} />
      </div>
      <ErrorMessage error={remove.error} />
    </li>
  );
}

const DAYS = [30, 90, 365, 0] as const;

function NewKey({ reload }: { reload: () => void }) {
  const { t } = useTranslation();
  const can = useCan();
  const [name, setName] = useState('');
  const [permissions, setPermissions] = useState<Permission[]>([]);
  const [readOnly, setReadOnly] = useState(true);
  const [days, setDays] = useState<number>(365);
  const [token, setToken] = useState<string>();
  const { run, ...state } = useAction(async () => {
    setToken(undefined);
    const created = await api<CreatedApiKey>('POST', '/api-keys', {
      name,
      permissions,
      readOnly,
      expiresInDays: days || null,
    });
    setToken(created.token);
    setName('');
    setPermissions([]);
    reload();
  });
  return (
    <Card title={t('newKey')}>
      <Success>
        {token && (
          <>
            <p>{t('keyCreated')}</p>
            <CopyBox label={t('apiKey')} text={token} />
          </>
        )}
      </Success>
      <Form onSubmit={() => void run()} submit={t('createKey')} {...state}>
        <Field
          label={t('name')}
          hint={t('keyNameHint')}
          value={name}
          onChange={(event) => setName(event.target.value)}
          required
          maxLength={100}
        />
        <fieldset className="mt-4">
          <legend className="font-medium">{t('keyPermissions')}</legend>
          {PERMISSIONS.filter((one) => can(one) && !NEVER_FOR_API_KEYS.includes(one)).map((one) => (
            <Checkbox
              key={one}
              label={t(`permission.${one}`)}
              checked={permissions.includes(one)}
              onChange={({ target }) =>
                setPermissions(
                  target.checked
                    ? [...permissions, one]
                    : permissions.filter((item) => item !== one),
                )
              }
            />
          ))}
        </fieldset>
        <div className="mt-3">
          <Checkbox
            label={t('onlyReading')}
            checked={readOnly}
            onChange={(event) => setReadOnly(event.target.checked)}
          />
        </div>
        <Select
          label={t('validFor')}
          value={days}
          onChange={(event) => setDays(Number(event.target.value))}
        >
          {DAYS.map((count) => (
            <option key={count} value={count}>
              {count ? t('daysCount', { number: count }) : t('neverExpires')}
            </option>
          ))}
        </Select>
      </Form>
    </Card>
  );
}
