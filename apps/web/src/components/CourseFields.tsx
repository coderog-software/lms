import type { CoursePlaces } from '@coderog/contracts';
import { useTranslation } from 'react-i18next';
import { useSite } from '../session';
import { Field, Select, TextArea } from './ui';

export interface CourseText {
  title: string;
  subject: string;
  summary: string;
}

export function CourseFields<T extends CourseText>({
  value,
  onChange,
}: {
  value: T;
  onChange: (value: T) => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      <Field
        label={t('courseTitle')}
        value={value.title}
        onChange={(event) => onChange({ ...value, title: event.target.value })}
        required
        maxLength={200}
      />
      <Field
        label={t('subject')}
        value={value.subject}
        onChange={(event) => onChange({ ...value, subject: event.target.value })}
        maxLength={100}
      />
      <TextArea
        label={t('summary')}
        rows={3}
        value={value.summary}
        onChange={(event) => onChange({ ...value, summary: event.target.value })}
        maxLength={2000}
      />
    </>
  );
}

/** Where a course belongs. Hidden when there is nothing to choose. */
export function CoursePlace({
  places,
  value,
  onChange,
}: {
  places: CoursePlaces;
  value: string | null;
  onChange: (orgUnitId: string | null) => void;
}) {
  const { t } = useTranslation();
  const { site } = useSite();
  const choices = places.orgUnits.length + (places.wholeOrganization ? 1 : 0);
  if (site.type === 'individual_tutor' || choices < 2) return null;
  return (
    <Select
      label={t('place')}
      value={value ?? ''}
      onChange={(event) => onChange(event.target.value || null)}
    >
      {places.wholeOrganization && <option value="">{t('wholeOrganization')}</option>}
      {places.orgUnits.map((unit) => (
        <option key={unit.id} value={unit.id}>
          {unit.name}
        </option>
      ))}
    </Select>
  );
}
