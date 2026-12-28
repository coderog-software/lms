import type { DeviceList, RecoveryCodes, TwoFactorSetup } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { encode } from 'uqr';
import { api } from '../api';
import { NewPassword } from '../components/NewPassword';
import {
  Button,
  Card,
  CopyBox,
  ErrorMessage,
  Field,
  Form,
  LoadState,
  Page,
  Success,
} from '../components/ui';
import { useAction, useDateTime, useLoad } from '../hooks';
import { useApp, useSession } from '../session';

export default function Account() {
  const { t } = useTranslation();
  const { session } = useSession();
  const platform = useApp().kind === 'platform';
  return (
    <Page title={t('account')}>
      {session?.twoFactorSetupRequired && (
        <p className="mt-4 max-w-2xl rounded border border-amber-400 bg-amber-50 p-3">
          {t(platform ? 'platformTwoFactorRequired' : 'twoFactorRequired')}
        </p>
      )}
      <TwoFactor />
      {!session?.twoFactorSetupRequired && (
        <>
          <ChangePassword />
          {!platform && <Devices />}
        </>
      )}
    </Page>
  );
}

function ChangePassword() {
  const { t } = useTranslation();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [done, setDone] = useState(false);
  const { run, ...state } = useAction(async () => {
    setDone(false);
    await api('POST', '/me/password', { currentPassword: current, newPassword: next });
    setCurrent('');
    setNext('');
    setDone(true);
  });
  return (
    <Card title={t('changePassword')}>
      <Form onSubmit={() => void run()} submit={t('save')} {...state}>
        <PasswordField value={current} onChange={setCurrent} />
        <NewPassword value={next} onChange={setNext} />
      </Form>
      <Success>{done && t('passwordChanged')}</Success>
    </Card>
  );
}

function TwoFactor() {
  const { t } = useTranslation();
  const { session, refresh } = useSession();
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [setup, setSetup] = useState<TwoFactorSetup | null>(null);
  const [recovery, setRecovery] = useState<string[] | null>(null);
  const enabled = session?.user.twoFactorEnabled;
  /** Platform administrators always need it. */
  const fixed = useApp().kind === 'platform' && enabled;

  const start = useAction(async () => {
    if (enabled) {
      await api('POST', '/me/two-factor/disable', { password });
      await refresh();
    } else {
      setSetup(await api<TwoFactorSetup>('POST', '/me/two-factor/setup', { password }));
    }
    setPassword('');
  });
  const finish = useAction(async () => {
    const result = await api<RecoveryCodes>('POST', '/me/two-factor/enable', { code });
    setRecovery(result.recoveryCodes);
    setSetup(null);
    setCode('');
  });

  return (
    <Card title={t('twoFactor')}>
      {recovery ? (
        <>
          <Success>{t('twoFactorOn')}</Success>
          <p className="mt-4">{t('recoveryHint')}</p>
          <CopyBox label={t('recoveryCodes')} text={recovery.join('\n')} />
          <div className="mt-4">
            <Button
              kind="main"
              onClick={() => {
                setRecovery(null);
                void refresh();
              }}
            >
              {t('codesSaved')}
            </Button>
          </div>
        </>
      ) : setup ? (
        <>
          <p>{t('scanCode')}</p>
          <QrCode text={setup.uri} label={t('qrCode')} />
          <p className="mt-2">
            {t('typeSecret')}{' '}
            <bdi dir="ltr" className="font-mono break-all">
              {setup.secret.match(/.{1,4}/g)?.join(' ')}
            </bdi>
          </p>
          <Form onSubmit={() => void finish.run()} submit={t('turnOn')} {...finish}>
            <Field
              label={t('sixDigits')}
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="\s*[0-9]{6}\s*"
              dir="ltr"
              value={code}
              onChange={(event) => setCode(event.target.value)}
              required
            />
          </Form>
        </>
      ) : (
        <>
          <p>{enabled ? t('twoFactorIsOn') : t('twoFactorIntro')}</p>
          {!fixed && (
            <Form
              onSubmit={() => void start.run()}
              submit={enabled ? t('turnOff') : t('setUp')}
              {...start}
            >
              <PasswordField value={password} onChange={setPassword} />
            </Form>
          )}
        </>
      )}
    </Card>
  );
}

function PasswordField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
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

function QrCode({ text, label }: { text: string; label: string }) {
  const { data, size } = encode(text, { border: 4 });
  const path = data
    .flatMap((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : '')))
    .join('');
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${size} ${size}`}
      className="mt-3 size-56 bg-white"
    >
      <path d={path} fill="#000" shapeRendering="crispEdges" />
    </svg>
  );
}

function Devices() {
  const { t } = useTranslation();
  const dateTime = useDateTime();
  const { data, error, reload } = useLoad<DeviceList>('/me/sessions');
  const end = useAction(async (id: string) => {
    await api('DELETE', `/me/sessions/${id}`);
    reload();
  });
  return (
    <Card title={t('devices')}>
      {!data ? (
        <LoadState error={error} reload={reload} />
      ) : (
        <ul className="divide-y divide-slate-200">
          {data.items.map((device) => (
            <li key={device.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div>
                <p className="font-medium">
                  <bdi>{describe(device.userAgent) || t('unknownDevice')}</bdi>
                  {device.current && ` (${t('thisDevice')})`}
                </p>
                <p className="text-sm text-slate-600">
                  {t('lastUsed', { time: dateTime(device.lastSeenAt) })} ·{' '}
                  <bdi dir="ltr">{device.ipAddress}</bdi>
                </p>
              </div>
              {!device.current && (
                <Button disabled={end.busy} onClick={() => void end.run(device.id)}>
                  {t('signOut')}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <ErrorMessage error={end.error} />
    </Card>
  );
}

/** A rough name, enough for someone to recognize their own phone. */
function describe(userAgent: string): string {
  const find = (names: [RegExp, string][]) => names.find(([test]) => test.test(userAgent))?.[1];
  const browser = find([
    [/Edg\//, 'Edge'],
    [/OPR\//, 'Opera'],
    [/SamsungBrowser/, 'Samsung Internet'],
    [/Firefox|FxiOS/, 'Firefox'],
    [/Chrome|CriOS/, 'Chrome'],
    [/Safari/, 'Safari'],
  ]);
  const system = find([
    [/Android/, 'Android'],
    [/iPhone/, 'iPhone'],
    [/iPad/, 'iPad'],
    [/Windows/, 'Windows'],
    [/Mac OS/, 'Mac'],
    [/Linux/, 'Linux'],
  ]);
  return [browser, system].filter(Boolean).join(', ');
}
