import type { SignupResult } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../api';
import { NewPassword } from '../components/NewPassword';
import { buttonStyle, Card, ErrorMessage, Form, Page } from '../components/ui';
import { useAction, useLinkToken } from '../hooks';
import { SlugField } from './OrganizationFields';
import { refuseReserved } from './slug';

/** Opened from the sign-up email. */
export function Confirm() {
  const { t } = useTranslation();
  const token = useLinkToken();
  const [password, setPassword] = useState('');
  /** Only asked when someone else took the first choice in the meantime. */
  const [slug, setSlug] = useState<string | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const { run, ...state } = useAction(async () => {
    if (slug !== null) refuseReserved(slug);
    try {
      const input = { token, password, ...(slug === null ? {} : { slug }) };
      setUrl((await api<SignupResult>('POST', '/signup/confirm', input)).url);
    } catch (error) {
      if (error instanceof ApiError && error.code === 'slug_taken') setSlug(slug ?? '');
      throw error;
    }
  });
  if (url) {
    return (
      <Page key="done" title={t('siteReady')}>
        <p className="mt-3">
          {t('siteReadyHint')} <bdi className="font-semibold break-all">{new URL(url).host}</bdi>
        </p>
        <p className="mt-5">
          <a href={url} className={buttonStyle('main')}>
            {t('goToSite')}
          </a>
        </p>
      </Page>
    );
  }
  return (
    <Page key="form" title={t('choosePassword')}>
      <Card>
        {token.length < 20 ? (
          <ErrorMessage error={new ApiError('link_expired')} />
        ) : (
          <Form onSubmit={() => void run()} submit={t('openSite')} {...state}>
            {slug !== null && <SlugField value={slug} onChange={setSlug} />}
            <NewPassword value={password} onChange={setPassword} />
          </Form>
        )}
      </Card>
    </Page>
  );
}
