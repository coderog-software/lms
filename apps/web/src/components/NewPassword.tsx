import { PASSWORD_MIN_LENGTH } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Checkbox, Field } from './ui';

/** One box that can be shown is easier than typing everything twice. */
export function NewPassword({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const { t } = useTranslation();
  const [visible, setVisible] = useState(false);
  return (
    <>
      <Field
        label={t('newPassword')}
        hint={t('passwordHint', { length: PASSWORD_MIN_LENGTH })}
        type={visible ? 'text' : 'password'}
        autoComplete="new-password"
        minLength={PASSWORD_MIN_LENGTH}
        maxLength={128}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        required
      />
      <Checkbox
        label={t('showPassword')}
        checked={visible}
        onChange={(event) => setVisible(event.target.checked)}
      />
    </>
  );
}
