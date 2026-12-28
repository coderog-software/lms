import {
  presetRole,
  type Assignable,
  type NewAssignment,
  type PresetRoleKey,
} from '@coderog/contracts';
import { useTranslation } from 'react-i18next';
import { useSite } from '../session';
import { Select } from './ui';

export interface RoleChoice {
  /** `preset:teacher` or `custom:<id>`. */
  role: string;
  place: string;
}

export const firstChoice = ({
  presets,
  custom,
  wholeOrganization,
  orgUnits,
}: Assignable): RoleChoice => {
  const preset = presets.includes('student') ? 'student' : presets[0];
  return {
    role: preset ? `preset:${preset}` : `custom:${custom[0]?.id ?? ''}`,
    place: wholeOrganization ? '' : (orgUnits[0]?.id ?? ''),
  };
};

export function toAssignment({ role, place }: RoleChoice): NewAssignment {
  const [kind, value = ''] = role.split(':');
  return {
    role: kind === 'preset' ? { preset: value as PresetRoleKey } : { roleId: value },
    orgUnitId: place && !needsWholeOrganization(role) ? place : null,
  };
}

const needsWholeOrganization = (role: string) =>
  role.startsWith('preset:') && presetRole(role.slice(7) as PresetRoleKey).scope === 'tenant';

/** Offers only what the server says this person may give. */
export function RolePicker({
  options,
  value,
  onChange,
}: {
  options: Assignable;
  value: RoleChoice;
  onChange: (value: RoleChoice) => void;
}) {
  const { t } = useTranslation();
  const { site } = useSite();
  return (
    <>
      <Select
        label={t('role')}
        value={value.role}
        onChange={(event) => onChange({ ...value, role: event.target.value })}
      >
        {options.presets.map((key) => (
          <option key={key} value={`preset:${key}`}>
            {t(`role.${key}`)}
          </option>
        ))}
        {options.custom.map(({ id, name }) => (
          <option key={id} value={`custom:${id}`}>
            {name}
          </option>
        ))}
      </Select>
      {/* A solo tutor never needs to think about places. */}
      {site.type !== 'individual_tutor' && !needsWholeOrganization(value.role) && (
        <Select
          label={t('place')}
          value={value.place}
          onChange={(event) => onChange({ ...value, place: event.target.value })}
        >
          {options.wholeOrganization && <option value="">{t('wholeOrganization')}</option>}
          {options.orgUnits.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </Select>
      )}
    </>
  );
}
