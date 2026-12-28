import type { LoginResult } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, useLocation } from 'react-router';
import { api, ApiError } from '../api';
import { Button, Card, Field, Form, Page } from '../components/ui';
import { useAction } from '../hooks';
import type { TextKey } from '../i18n';
import { useSession } from '../session';

export function Login({
  forgot,
}: {
  /** What people without a password can do: ask for a link here, or read this text. */
  forgot: 'link' | TextKey;
}) {
  const { t } = useTranslation();
  const { session, refresh } = useSession();
  const location = useLocation();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [challenge, setChallenge] = useState<string | null>(null);

  const next = async (result: LoginResult) => {
    if (result.status === 'two_factor_required') setChallenge(result.challenge);
    else await refresh();
  };
  const first = useAction(async () => {
    await next(await api('POST', '/auth/login', { identifier, password }));
  });
  const startAgain = () => {
    setChallenge(null);
    setCode('');
    setPassword('');
  };
  const second = useAction(async () => {
    try {
      await next(await api('POST', '/auth/two-factor', { challenge, code }));
    } catch (error) {
      if (error instanceof ApiError && error.code === 'challenge_expired') startAgain();
      throw error;
    }
  });

  if (session) {
    const { from } = (location.state ?? {}) as { from?: string };
    return <Navigate to={from ?? '/'} replace />;
  }
  if (challenge) {
    return (
      <Page key="code" title={t('twoFactor')}>
        <Card>
          <Form onSubmit={() => void second.run()} submit={t('signIn')} {...second}>
            <Field
              label={t('code')}
              hint={t('codeHint')}
              value={code}
              onChange={(event) => setCode(event.target.value)}
              autoComplete="one-time-code"
              autoCapitalize="none"
              dir="ltr"
              required
              minLength={6}
              maxLength={20}
              autoFocus
            />
          </Form>
          <div className="mt-3">
            <Button onClick={startAgain}>{t('back')}</Button>
          </div>
        </Card>
      </Page>
    );
  }
  return (
    <Page key="password" title={t('signIn')}>
      <Card>
        <Form
          onSubmit={() => void first.run()}
          submit={t('signIn')}
          busy={first.busy}
          error={first.error ?? second.error}
        >
          <Field
            label={t('identifier')}
            value={identifier}
            onChange={(event) => setIdentifier(event.target.value)}
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            required
          />
          <Field
            label={t('password')}
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete="current-password"
            required
          />
        </Form>
        <p className="mt-5">
          {forgot === 'link' ? (
            <Link to="/forgot-password" className="inline-block py-2 underline">
              {t('forgotPassword')}
            </Link>
          ) : (
            t(forgot)
          )}
        </p>
      </Card>
    </Page>
  );
}
