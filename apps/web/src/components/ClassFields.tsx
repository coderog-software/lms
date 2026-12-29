import type { Meeting, MeetingProviderList, WeeklySlot } from '@coderog/contracts';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { useLoad } from '../hooks';
import { weekdays } from '../intl';
import { TimeZoneSelect } from './choices';
import { Button, Field, Select } from './ui';

export interface ClassInput {
  name: string;
  timeZone: string;
  startsOn: string;
  endsOn: string | null;
  slots: WeeklySlot[];
  meeting: Meeting;
}

export function ClassFields<T extends ClassInput>({
  value,
  onChange,
  anyZone,
}: {
  value: T;
  onChange: (value: T) => void;
  /** Text for an empty time zone, where that is allowed. */
  anyZone?: string;
}) {
  const { t } = useTranslation();
  return (
    <>
      <Field
        label={t('className')}
        value={value.name}
        onChange={(event) => onChange({ ...value, name: event.target.value })}
        required
        maxLength={200}
      />
      <Field
        label={t('firstDay')}
        type="date"
        value={value.startsOn}
        onChange={(event) => onChange({ ...value, startsOn: event.target.value })}
        required
      />
      <Field
        label={t('lastDay')}
        hint={t('lastDayHint')}
        type="date"
        min={value.startsOn}
        value={value.endsOn ?? ''}
        onChange={(event) => onChange({ ...value, endsOn: event.target.value || null })}
      />
      <TimeZoneSelect
        value={value.timeZone}
        onChange={(timeZone) => onChange({ ...value, timeZone })}
        {...(anyZone === undefined ? {} : { empty: anyZone })}
      />
      <Slots value={value.slots} onChange={(slots) => onChange({ ...value, slots })} />
      <MeetingFields
        value={value.meeting}
        onChange={(meeting) => onChange({ ...value, meeting })}
      />
    </>
  );
}

function Slots({
  value,
  onChange,
}: {
  value: WeeklySlot[];
  onChange: (value: WeeklySlot[]) => void;
}) {
  const { t, i18n } = useTranslation();
  const hint = useId();
  const change = (index: number, part: Partial<WeeklySlot>) =>
    onChange(value.map((slot, at) => (at === index ? { ...slot, ...part } : slot)));
  const add = () => {
    const last = value.at(-1) ?? { weekday: 0, startTime: '09:00', durationMinutes: 60 };
    onChange([...value, { ...last, weekday: (last.weekday % 7) + 1 }]);
  };
  return (
    <fieldset className="mt-6" aria-describedby={hint}>
      <legend className="font-medium">{t('weeklyTimes')}</legend>
      <p id={hint} className="mt-1 text-sm text-slate-600">
        {t('weeklyTimesHint')}
      </p>
      {value.map((slot, index) => (
        <div
          key={index}
          role="group"
          aria-label={t('weeklyTime', { number: index + 1 })}
          className="mt-3 rounded border border-slate-200 px-4 pb-4"
        >
          <div className="grid gap-x-4 sm:grid-cols-3">
            <Select
              label={t('weekday')}
              value={slot.weekday}
              onChange={(event) => change(index, { weekday: Number(event.target.value) })}
            >
              {weekdays(i18n.language).map(([day, name]) => (
                <option key={day} value={day}>
                  {name}
                </option>
              ))}
            </Select>
            <TimeFields value={slot} onChange={(part) => change(index, part)} />
          </div>
          <div className="mt-3">
            <Button onClick={() => onChange(value.filter((_, at) => at !== index))}>
              {t('removeTime', { number: index + 1 })}
            </Button>
          </div>
        </div>
      ))}
      <div className="mt-3">
        <Button onClick={add} disabled={value.length >= 21}>
          {t('addTime')}
        </Button>
      </div>
    </fieldset>
  );
}

export function TimeFields({
  value,
  onChange,
}: {
  value: { startTime: string; durationMinutes: number };
  onChange: (value: { startTime?: string; durationMinutes?: number }) => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      <Field
        label={t('startTime')}
        type="time"
        value={value.startTime}
        onChange={(event) => onChange({ startTime: event.target.value })}
        required
      />
      <Field
        label={t('minutes')}
        type="number"
        min={5}
        max={720}
        value={value.durationMinutes || ''}
        onChange={(event) => onChange({ durationMinutes: Number(event.target.value) })}
        required
      />
    </>
  );
}

const KINDS = ['none', 'jitsi', 'link'] as const;

function MeetingFields({
  value,
  onChange,
}: {
  value: Meeting;
  onChange: (value: Meeting) => void;
}) {
  const { t } = useTranslation();
  const providers = useLoad<MeetingProviderList>('/classes/meeting-providers').data?.items ?? [];
  const chosen = value.kind === 'provider' ? value.provider : null;
  // A service that was turned off since then stays visible for this class.
  const off = chosen !== null && !providers.some(({ key }) => key === chosen);
  return (
    <>
      <Select
        label={t('meeting')}
        value={chosen === null ? value.kind : `provider:${chosen}`}
        onChange={(event) => {
          const [kind, provider] = event.target.value.split(':') as [Meeting['kind'], string];
          if (kind === 'provider') onChange({ kind, provider, host: null });
          else onChange(kind === 'link' ? { kind, url: '' } : { kind });
        }}
      >
        {providers.map(({ key, name }) => (
          <option key={key} value={`provider:${key}`}>
            {t('meeting.provider', { name })}
          </option>
        ))}
        {off && <option value={`provider:${chosen}`}>{chosen}</option>}
        {KINDS.map((kind) => (
          <option key={kind} value={kind}>
            {t(`meeting.${kind}`)}
          </option>
        ))}
      </Select>
      {value.kind === 'provider' && providers.find(({ key }) => key === chosen)?.hosts && (
        <Field
          label={t('meetingHost')}
          hint={t('meetingHostHint')}
          type="email"
          dir="ltr"
          autoComplete="off"
          value={value.host ?? ''}
          onChange={(event) => onChange({ ...value, host: event.target.value || null })}
          maxLength={254}
        />
      )}
      {value.kind === 'link' && (
        <Field
          label={t('meetingLink')}
          hint={t('meetingLinkHint')}
          type="url"
          dir="ltr"
          pattern="https://.+"
          value={value.url}
          onChange={(event) => onChange({ kind: 'link', url: event.target.value })}
          required
          maxLength={1000}
        />
      )}
    </>
  );
}
