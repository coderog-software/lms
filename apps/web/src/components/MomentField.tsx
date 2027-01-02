import { wallClock } from '../intl';
import { Field } from './ui';

/** A moment on the clock of this device. Empty: none. */
export function MomentField({
  label,
  hint,
  value,
  onChange,
}: {
  label: string;
  hint?: string;
  value: string | null;
  onChange: (value: string | null) => void;
}) {
  const { date, time } = value ? wallClock(value) : { date: '', time: '' };
  return (
    <Field
      label={label}
      {...(hint && { hint })}
      type="datetime-local"
      defaultValue={value ? `${date}T${time}` : ''}
      onChange={({ target }) => {
        const moment = new Date(target.value);
        onChange(Number.isNaN(moment.getTime()) ? null : moment.toISOString());
      }}
    />
  );
}
