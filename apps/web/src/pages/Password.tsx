import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { api, ApiError } from '../api';
import { NewPassword } from '../components/NewPassword';
import { Card, ErrorMessage, Field, Form, Page, Success } from '../components/ui';
import { useAction } from '../hooks';
import { useSession } from '../session';

export function ForgotPassword() {
  const { t } = useTranslation();
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const { run, ...state } = useAction(async () => {
    await api('POST', '/auth/password-reset', { email });
    setSent(true);
  });
  return (
    <Page title={t('forgotPassword')}>
      <Card>
        {!sent && (
          <Form onSubmit={() => void run()} submit={t('sendLink')} {...state}>
            <Field
              label={t('email')}
              type="email"
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
            />
          </Form>
        )}
        <Success>{sent && t('linkSent')}</Success>
      </Card>
    </Page>
  );
}

/** Opened from a one-time link. The secret is after the #, where servers never see it. */
export function SetPassword() {
  const { t } = useTranslation();
  const { refresh } = useSession();
  const [token] = useState(() => location.hash.slice(1));
  const [password, setPassword] = useState('');
  const [done, setDone] = useState(false);
  useEffect(() => {
    // Keeps the secret out of the browser history.
    if (location.hash) history.replaceState(history.state, '', location.pathname);
  }, []);
  const { run, ...state } = useAction(async () => {
    await api('POST', '/auth/password', { token, password });
    setDone(true);
    await refresh();
  });
  return (
    <Page title={t('choosePassword')}>
      <Card>
        {token.length < 20 ? (
          <ErrorMessage error={new ApiError('link_expired')} />
        ) : (
          !done && (
            <Form onSubmit={() => void run()} submit={t('save')} {...state}>
              <NewPassword value={password} onChange={setPassword} />
            </Form>
          )
        )}
        <Success>
          {done && (
            <>
              {t('passwordSaved')}{' '}
              <Link to="/login" className="font-medium underline">
                {t('signIn')}
              </Link>
            </>
          )}
        </Success>
      </Card>
    </Page>
  );
}
