import { LOCALES, type Locale, type TenantType } from '@coderog/contracts';
import type { ComponentProps } from 'react';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { countries, currencies, timeZones } from '../intl';
import { Select } from './ui';

interface ChoiceProps {
  value: string;
  onChange: (value: string) => void;
  /** Text for the empty choice. Without it, a choice is required. */
  empty?: string;
}

const choice = ({ value, onChange, empty }: ChoiceProps): ComponentProps<'select'> => ({
  value,
  required: empty === undefined,
  onChange: (event) => onChange(event.target.value),
});

export function TimeZoneSelect(props: ChoiceProps) {
  const { t } = useTranslation();
  const zones = useMemo(() => timeZones(props.value), [props.value]);
  return (
    <Select label={t('timeZone')} {...choice(props)}>
      {props.empty !== undefined && <option value="">{props.empty}</option>}
      {zones.map((zone) => (
        <option key={zone} value={zone}>
          {zone.replaceAll('_', ' ')}
        </option>
      ))}
    </Select>
  );
}

export function CurrencySelect(props: ChoiceProps) {
  const { t, i18n } = useTranslation();
  const items = useMemo(() => currencies(i18n.language), [i18n.language]);
  return (
    <Select label={t('currency')} {...choice(props)}>
      <option value="">{props.empty ?? t('choose')}</option>
      {items.map(([code, name]) => (
        <option key={code} value={code}>
          {name}
        </option>
      ))}
    </Select>
  );
}

export function CountrySelect(props: ChoiceProps) {
  const { t, i18n } = useTranslation();
  const items = useMemo(() => countries(i18n.language), [i18n.language]);
  return (
    <Select label={t('kind.country')} {...choice(props)}>
      <option value="">{props.empty ?? t('choose')}</option>
      {items.map(([code, name]) => (
        <option key={code} value={code}>
          {name}
        </option>
      ))}
    </Select>
  );
}

export function LanguageSelect({
  label,
  locales,
  value,
  onChange,
}: {
  label: string;
  locales: Locale[];
  value: Locale;
  onChange: (value: Locale) => void;
}) {
  return (
    <Select
      label={label}
      value={value}
      onChange={(event) => onChange(event.target.value as Locale)}
    >
      {locales.map((code) => (
        <option key={code} value={code} lang={code}>
          {LOCALES[code].name}
        </option>
      ))}
    </Select>
  );
}

const TYPES: TenantType[] = [
  'individual_tutor',
  'tuition_center',
  'institute',
  'enterprise',
  'international_network',
];

export function TypeSelect({
  value,
  onChange,
}: {
  value: TenantType;
  onChange: (value: TenantType) => void;
}) {
  const { t } = useTranslation();
  return (
    <Select
      label={t('organizationType')}
      value={value}
      onChange={(event) => onChange(event.target.value as TenantType)}
    >
      {TYPES.map((type) => (
        <option key={type} value={type}>
          {t(`type.${type}`)}
        </option>
      ))}
    </Select>
  );
}
