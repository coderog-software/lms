import type {
  AccessLink,
  NewPlatformAdminResult,
  PlatformAdmin,
  PlatformAdminList,
  PlatformRole,
} from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import {
  Button,
  Card,
  ConfirmButton,
  CopyBox,
  ErrorMessage,
  Field,
  Form,
  LoadState,
  Page,
  Select,
} from '../components/ui';
import { useAction, useDateTime, useLoad } from '../hooks';
import { useAdmin } from '../session';

const ROLES: PlatformRole[] = ['platform_admin', 'super_admin'];

export default function Admins() {
  const { t } = useTranslation();
  const me = useAdmin();
  const { data, error, reload } = useLoad<PlatformAdminList>('/admins');
  return (
    <Page title={t('admins')}>
      <p className="mt-3 max-w-prose text-slate-700">{t('adminsIntro')}</p>
      {!data ? (
        <LoadState error={error} reload={reload} />
      ) : (
        <ul className="mt-6 divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
          {data.items.map((admin) => (
            <Row key={admin.id} admin={admin} own={admin.id === me?.user.id} reload={reload} />
          ))}
        </ul>
      )}
      <NewAdmin onAdded={reload} />
    </Page>
  );
}

function Row({ admin, own, reload }: { admin: PlatformAdmin; own: boolean; reload: () => void }) {
  const { t } = useTranslation();
  const dateTime = useDateTime();
  const [link, setLink] = useState<AccessLink | null>(null);
  const path = `/admins/${admin.id}`;
  const disabled = admin.status === 'disabled';
  const otherRole = ROLES.find((role) => role !== admin.role)!;
  const action = useAction(async (work: () => Promise<unknown>) => {
    await work();
    reload();
  });
  return (
    <li className="p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-semibold">
          <bdi>{admin.displayName}</bdi>
        </h2>
        <span className="text-sm text-slate-600">{t(`status.${admin.status}`)}</span>
      </div>
      <p className="text-sm break-words text-slate-600">
        {t(`platformRole.${admin.role}`)} · <bdi>{admin.email}</bdi>
      </p>
      <p className="text-sm text-slate-600">
        {t('lastSignIn')}: {admin.lastLoginAt ? dateTime(admin.lastLoginAt) : t('never')}
      </p>
      {!own && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {!disabled && (
            <>
              <Button
                disabled={action.busy}
                onClick={() =>
                  void action.run(async () =>
                    setLink(await api<AccessLink>('POST', `${path}/access-link`)),
                  )
                }
              >
                {t('createLink')}
              </Button>
              <ConfirmButton
                key={admin.role}
                label={t('makeRole', { role: t(`platformRole.${otherRole}`) })}
                busy={action.busy}
                onConfirm={() => void action.run(() => api('PATCH', path, { role: otherRole }))}
              />
            </>
          )}
          {admin.twoFactorEnabled && (
            <ConfirmButton
              label={t('resetTwoFactor')}
              busy={action.busy}
              onConfirm={() => void action.run(() => api('DELETE', `${path}/two-factor`))}
            />
          )}
          <ConfirmButton
            key={admin.status}
            label={disabled ? t('enableAccount') : t('disableAccount')}
            busy={action.busy}
            onConfirm={() =>
              void action.run(async () => {
                setLink(null);
                await api('PATCH', path, { disabled: !disabled });
              })
            }
          />
        </div>
      )}
      {link && <Link link={link} />}
      <ErrorMessage error={action.error} />
    </li>
  );
}

function Link({ link }: { link: AccessLink }) {
  const { t } = useTranslation();
  const dateTime = useDateTime();
  return (
    <div className="mt-3">
      <p>{t('handOverLink', { time: dateTime(link.expiresAt) })}</p>
      <CopyBox label={t('oneTimeLink')} text={link.url} />
    </div>
  );
}

function NewAdmin({ onAdded }: { onAdded: () => void }) {
  const { t } = useTranslation();
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<PlatformRole>('platform_admin');
  const [link, setLink] = useState<AccessLink | null>(null);
  const { run, ...state } = useAction(async () => {
    setLink(null);
    const input = { displayName, email, role };
    const { accessLink } = await api<NewPlatformAdminResult>('POST', '/admins', input);
    setLink(accessLink);
    setDisplayName('');
    setEmail('');
    onAdded();
  });
  return (
    <Card title={t('addAdmin')}>
      <Form onSubmit={() => void run()} submit={t('addAdmin')} {...state}>
        <Field
          label={t('fullName')}
          value={displayName}
          onChange={(event) => setDisplayName(event.target.value)}
          autoComplete="off"
          required
          maxLength={200}
        />
        <Field
          label={t('email')}
          type="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          autoComplete="off"
          required
        />
        <Select
          label={t('role')}
          value={role}
          onChange={(event) => setRole(event.target.value as PlatformRole)}
        >
          {ROLES.map((value) => (
            <option key={value} value={value}>
              {t(`platformRole.${value}`)}
            </option>
          ))}
        </Select>
      </Form>
      <div role="status">{link && <Link link={link} />}</div>
    </Card>
  );
}
