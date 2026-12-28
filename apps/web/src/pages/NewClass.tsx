import type { ClassDetail, CourseDetail, CoursePlaces } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router';
import { api } from '../api';
import { ClassFields, type ClassInput } from '../components/ClassFields';
import { CoursePlace } from '../components/CourseFields';
import { Card, Form, LoadState, Page } from '../components/ui';
import { useAction, useLoad } from '../hooks';
import { wallClock } from '../intl';
import { useCan } from '../session';

export default function NewClass() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const { data, error, reload } = useLoad<CourseDetail>(`/courses/${id}`);
  return (
    <Page title={t('addClass')}>
      {data ? <NewClassForm course={data} /> : <LoadState error={error} reload={reload} />}
    </Page>
  );
}

function NewClassForm({ course }: { course: CourseDetail }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const can = useCan();
  const [input, setInput] = useState<ClassInput & { orgUnitId: string | null }>({
    name: '',
    orgUnitId: course.orgUnitId,
    timeZone: '',
    startsOn: wallClock(new Date().toISOString()).date,
    endsOn: null,
    slots: [{ weekday: 1, startTime: '09:00', durationMinutes: 60 }],
    meeting: { kind: 'none' },
  });
  const { run, ...state } = useAction(async () => {
    const { id } = await api<ClassDetail>('POST', '/classes', {
      ...input,
      courseId: course.id,
      timeZone: input.timeZone || null,
    });
    await navigate(`/classes/${id}`, { replace: true });
  });
  return (
    <Card>
      <p>
        {t('course')}: <bdi className="font-medium">{course.title}</bdi>
      </p>
      <Form onSubmit={() => void run()} submit={t('addClass')} {...state}>
        {can('courses.create') && (
          <Place
            value={input.orgUnitId}
            onChange={(orgUnitId) => setInput({ ...input, orgUnitId })}
          />
        )}
        <ClassFields value={input} onChange={setInput} anyZone={t('sameAsPlace')} />
      </Form>
    </Card>
  );
}

function Place(props: { value: string | null; onChange: (orgUnitId: string | null) => void }) {
  const { data } = useLoad<CoursePlaces>('/courses/places');
  // A teacher can teach a course of a branch where they open no courses themselves.
  const known =
    data &&
    (props.value === null
      ? data.wholeOrganization
      : data.orgUnits.some(({ id }) => id === props.value));
  return known ? <CoursePlace places={data} {...props} /> : null;
}
