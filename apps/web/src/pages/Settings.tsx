import {
  LOCALES,
  LOGO_MAX_BYTES,
  LOGO_TYPES,
  type Locale,
  type OrganizationSettings,
} from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../api';
import { ClosingCards } from '../components/ClosingCards';
import { CurrencySelect, LanguageSelect, TimeZoneSelect, TypeSelect } from '../components/choices';
import { PlanCard } from '../components/PlanCard';
import {
  Card,
  Checkbox,
  ConfirmButton,
  ErrorMessage,
  Field,
  Form,
  LoadState,
  Page,
  Success,
} from '../components/ui';
import { useAction, useLoad } from '../hooks';
import { useCan, useSite } from '../session';

export default function Settings() {
  const { t } = useTranslation();
  const can = useCan();
  const { data, error, reload } = useLoad<OrganizationSettings>('/organization/settings');
  return (
    <Page title={t('settings')}>
      {data ? (
        <>
          <Details initial={data} />
          <Logo />
          <PlanCard />
          {can('organization.own') && <ClosingCards />}
        </>
      ) : (
        <LoadState error={error} reload={reload} />
      )}
    </Page>
  );
}

function Details({ initial }: { initial: OrganizationSettings }) {
  const { t } = useTranslation();
  const { refreshSite } = useSite();
  const [values, setValues] = useState(initial);
  const [done, setDone] = useState(false);
  const change = (part: Partial<OrganizationSettings>) => {
    setDone(false);
    setValues({ ...values, ...part });
  };
  const { run, ...state } = useAction(async () => {
    setValues(await api<OrganizationSettings>('PUT', '/organization/settings', values));
    await refreshSite();
    setDone(true);
  });
  const { enabledLocales, defaultLocale } = values;
  return (
    <Card>
      <Form onSubmit={() => void run()} submit={t('save')} {...state}>
        <Field
          label={t('organizationName')}
          value={values.name}
          onChange={(event) => change({ name: event.target.value })}
          required
          maxLength={200}
        />
        <TypeSelect value={values.type} onChange={(type) => change({ type })} />
        <Field
          label={t('mainColor')}
          hint={t('mainColorHint')}
          type="color"
          value={values.primaryColor}
          onChange={(event) => change({ primaryColor: event.target.value })}
        />
        <fieldset className="mt-4">
          <legend className="font-medium">{t('languages')}</legend>
          {(Object.keys(LOCALES) as Locale[]).map((code) => (
            <Checkbox
              key={code}
              label={<span lang={code}>{LOCALES[code].name}</span>}
              checked={enabledLocales.includes(code)}
              // The main language is always offered.
              disabled={code === defaultLocale}
              onChange={(event) =>
                change({
                  enabledLocales: event.target.checked
                    ? [...enabledLocales, code]
                    : enabledLocales.filter((item) => item !== code),
                })
              }
            />
          ))}
        </fieldset>
        <LanguageSelect
          label={t('mainLanguage')}
          locales={enabledLocales}
          value={defaultLocale}
          onChange={(code) => change({ defaultLocale: code })}
        />
        <TimeZoneSelect value={values.timeZone} onChange={(timeZone) => change({ timeZone })} />
        <CurrencySelect value={values.currency} onChange={(currency) => change({ currency })} />
      </Form>
      <Success>{done && t('saved')}</Success>
    </Card>
  );
}

function Logo() {
  const { t } = useTranslation();
  const { site, refreshSite } = useSite();
  const { logoUrl } = site.branding;
  const upload = useAction(async (file: File | undefined) => {
    if (!file) return;
    if (!(LOGO_TYPES as readonly string[]).includes(file.type) || file.size > LOGO_MAX_BYTES) {
      throw new ApiError('invalid_logo');
    }
    await api('PUT', '/organization/logo', file);
    await refreshSite();
  });
  const remove = useAction(async () => {
    await api('DELETE', '/organization/logo');
    await refreshSite();
  });
  return (
    <Card title={t('logo')}>
      {logoUrl && (
        <img
          src={logoUrl}
          alt={t('logo')}
          className="size-24 rounded border border-slate-200 object-contain"
        />
      )}
      <Field
        label={t('chooseLogo')}
        hint={t('logoHint')}
        type="file"
        accept={LOGO_TYPES.join(',')}
        disabled={upload.busy}
        onChange={(event) => {
          void upload.run(event.target.files?.[0]);
          // So choosing the same file again also counts.
          event.target.value = '';
        }}
      />
      {logoUrl && (
        <div className="mt-4">
          <ConfirmButton
            label={t('removeLogo')}
            busy={remove.busy}
            onConfirm={() => void remove.run()}
          />
        </div>
      )}
      <ErrorMessage error={upload.error ?? remove.error} />
    </Card>
  );
}
