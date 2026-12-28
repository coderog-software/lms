import type { TermInput } from '@coderog/contracts';
import { useTranslation } from 'react-i18next';
import { Field } from './ui';

export function TermFields({
  value,
  onChange,
}: {
  value: TermInput;
  onChange: (value: TermInput) => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      <Field
        label={t('termName')}
        hint={t('termNameHint')}
        value={value.title}
        onChange={(event) => onChange({ ...value, title: event.target.value })}
        maxLength={100}
        required
      />
      <div className="grid gap-x-4 sm:grid-cols-2">
        <Field
          label={t('firstDay')}
          type="date"
          value={value.startsOn}
          onChange={(event) => onChange({ ...value, startsOn: event.target.value })}
          required
        />
        <Field
          label={t('lastDay')}
          type="date"
          value={value.endsOn}
          min={value.startsOn}
          onChange={(event) => onChange({ ...value, endsOn: event.target.value })}
          required
        />
      </div>
    </>
  );
}
