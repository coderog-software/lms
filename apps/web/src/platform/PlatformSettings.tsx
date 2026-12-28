import type { PlanList, PlatformSettingsView } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { Card, Checkbox, Field, Form, LoadState, Page, Select, Success } from '../components/ui';
import { useAction, useLoad } from '../hooks';

export default function PlatformSettings() {
  const { t } = useTranslation();
  const { data, error, reload } = useLoad<PlatformSettingsView>('/settings');
  const plans = useLoad<PlanList>('/plans');
  return (
    <Page title={t('settings')}>
      {data && plans.data ? (
        <SettingsForm initial={data} plans={plans.data} />
      ) : (
        <LoadState error={error ?? plans.error} reload={data ? plans.reload : reload} />
      )}
    </Page>
  );
}

function SettingsForm({ initial, plans }: { initial: PlatformSettingsView; plans: PlanList }) {
  const { t } = useTranslation();
  const { emailEnabled, ...settings } = initial;
  const [values, setValues] = useState(settings);
  const [done, setDone] = useState(false);
  const change = (part: Partial<typeof values>) => {
    setDone(false);
    setValues({ ...values, ...part });
  };
  const { run, ...state } = useAction(async () => {
    await api('PUT', '/settings', values);
    setDone(true);
  });
  return (
    <Card>
      <Form onSubmit={() => void run()} submit={t('save')} {...state}>
        <Checkbox
          label={t('allowSignup')}
          checked={values.signupOpen}
          onChange={(event) => change({ signupOpen: event.target.checked })}
        />
        <p className="mt-2 text-slate-700">{t('allowSignupHint')}</p>
        {!emailEnabled && (
          <p className="mt-3 rounded border border-amber-400 bg-amber-50 p-3">
            {t('signupNeedsEmail')}
          </p>
        )}
        <Select
          label={t('defaultPlan')}
          value={values.defaultPlanId ?? ''}
          onChange={(event) => change({ defaultPlanId: event.target.value || null })}
        >
          <option value="">{t('noPlan')}</option>
          {plans.items.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </Select>
        <Field
          label={t('trialDays')}
          hint={t('trialDaysHint')}
          type="number"
          min={0}
          max={730}
          value={values.trialDays}
          onChange={(event) => change({ trialDays: Number(event.target.value) })}
          required
        />
        <Field
          label={t('graceDays')}
          hint={t('graceDaysHint')}
          type="number"
          min={0}
          max={365}
          value={values.graceDays}
          onChange={(event) => change({ graceDays: Number(event.target.value) })}
          required
        />
      </Form>
      <Success>{done && t('saved')}</Success>
    </Card>
  );
}
