import type { CourseDetail, CoursePlaces } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api } from '../api';
import { CourseFields, CoursePlace } from '../components/CourseFields';
import { Card, Form, LoadState, Page } from '../components/ui';
import { useAction, useLoad } from '../hooks';

export default function NewCourse() {
  const { t } = useTranslation();
  const { data, error, reload } = useLoad<CoursePlaces>('/courses/places');
  return (
    <Page title={t('addCourse')}>
      {data ? <NewCourseForm places={data} /> : <LoadState error={error} reload={reload} />}
    </Page>
  );
}

function NewCourseForm({ places }: { places: CoursePlaces }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [course, setCourse] = useState({
    title: '',
    subject: '',
    summary: '',
    orgUnitId: places.wholeOrganization ? null : (places.orgUnits[0]?.id ?? null),
  });
  const { run, ...state } = useAction(async () => {
    const { id } = await api<CourseDetail>('POST', '/courses', course);
    await navigate(`/courses/${id}`, { replace: true });
  });
  return (
    <Card>
      <Form onSubmit={() => void run()} submit={t('addCourse')} {...state}>
        <CourseFields value={course} onChange={setCourse} />
        <CoursePlace
          places={places}
          value={course.orgUnitId}
          onChange={(orgUnitId) => setCourse({ ...course, orgUnitId })}
        />
      </Form>
    </Card>
  );
}
