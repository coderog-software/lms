import { LOCALES, type Locale, type NewOrganization } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CurrencySelect, LanguageSelect, TimeZoneSelect, TypeSelect } from '../components/choices';
import { Field } from '../components/ui';
import { usePlatform } from './platform-site';
import { SLUG_PATTERN, suggestSlug } from './slug';

/** The values of a new organization, starting with what the browser knows. */
export function useNewOrganization() {
  const { i18n } = useTranslation();
  return useState<NewOrganization>(() => ({
    name: '',
    slug: '',
    type: 'individual_tutor',
    locale: i18n.language as Locale,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    currency: '',
    ownerName: '',
    ownerEmail: '',
  }));
}

export function SlugField({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const { t } = useTranslation();
  const { baseDomain } = usePlatform();
  return (
    <Field
      label={t('siteAddress')}
      hint={t('siteAddressHint', { address: `${value || 'name'}.${baseDomain}` })}
      value={value}
      onChange={(event) => onChange(event.target.value.toLowerCase())}
      pattern={SLUG_PATTERN}
      title={t('siteAddressRule')}
      autoComplete="off"
      autoCapitalize="none"
      spellCheck={false}
      dir="ltr"
      minLength={3}
      maxLength={40}
      required
    />
  );
}

export function OrganizationFields({
  values,
  onChange,
  own,
}: {
  values: NewOrganization;
  onChange: (values: NewOrganization) => void;
  /** Whether people fill this in about themselves. */
  own: boolean;
}) {
  const { t } = useTranslation();
  const change = (part: Partial<NewOrganization>) => onChange({ ...values, ...part });
  return (
    <>
      <Field
        label={own ? t('yourName') : t('ownerName')}
        value={values.ownerName}
        onChange={(event) => change({ ownerName: event.target.value })}
        autoComplete={own ? 'name' : 'off'}
        required
        maxLength={200}
      />
      <Field
        label={own ? t('email') : t('ownerEmail')}
        type="email"
        value={values.ownerEmail}
        onChange={(event) => change({ ownerEmail: event.target.value })}
        autoComplete={own ? 'email' : 'off'}
        required
      />
      <Field
        label={t('organizationName')}
        value={values.name}
        onChange={(event) => {
          const name = event.target.value;
          // Follows the name until someone types an address of their own.
          const follows = values.slug === suggestSlug(values.name);
          change({ name, ...(follows ? { slug: suggestSlug(name) } : {}) });
        }}
        autoComplete={own ? 'organization' : 'off'}
        required
        maxLength={200}
      />
      <SlugField value={values.slug} onChange={(slug) => change({ slug })} />
      <TypeSelect value={values.type} onChange={(type) => change({ type })} />
      <LanguageSelect
        label={t('mainLanguage')}
        locales={Object.keys(LOCALES) as Locale[]}
        value={values.locale}
        onChange={(locale) => change({ locale })}
      />
      <TimeZoneSelect value={values.timeZone} onChange={(timeZone) => change({ timeZone })} />
      <CurrencySelect value={values.currency} onChange={(currency) => change({ currency })} />
    </>
  );
}
