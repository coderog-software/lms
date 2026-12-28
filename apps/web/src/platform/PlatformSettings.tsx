import type { PlatformSettingsView } from '@coderog/contracts';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { Card, Checkbox, ErrorMessage, LoadState, Page } from '../components/ui';
import { useAction, useLoad } from '../hooks';

export default function PlatformSettings() {
  const { t } = useTranslation();
  const { data, error, reload, setData } = useLoad<PlatformSettingsView>('/settings');
  const save = useAction(async (signupOpen: boolean) => {
    setData(await api<PlatformSettingsView>('PUT', '/settings', { signupOpen }));
  });
  return (
    <Page title={t('settings')}>
      {!data ? (
        <LoadState error={error} reload={reload} />
      ) : (
        <Card>
          <Checkbox
            label={t('allowSignup')}
            checked={data.signupOpen}
            disabled={save.busy}
            onChange={(event) => void save.run(event.target.checked)}
          />
          <p className="mt-2 text-slate-700">{t('allowSignupHint')}</p>
          {!data.emailEnabled && (
            <p className="mt-3 rounded border border-amber-400 bg-amber-50 p-3">
              {t('signupNeedsEmail')}
            </p>
          )}
          <ErrorMessage error={save.error} />
        </Card>
      )}
    </Page>
  );
}
