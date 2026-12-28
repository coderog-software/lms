import type { ChildList } from '@coderog/contracts';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';
import { CourseCards } from '../components/HomeCourses';
import { NextSessions } from '../components/HomeClasses';
import { MyInvoices } from '../components/MyInvoices';
import { Section, StudentRecord } from '../components/StudentRecord';
import { NextTasks } from '../components/Tasks';
import { LoadState, Page } from '../components/ui';
import { ApiError } from '../api';
import { useLoad } from '../hooks';

/** Everything that a parent can see about one child. */
export default function Child() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const { data, error, reload } = useLoad<ChildList>('/learning/children');
  const child = data?.items.find((item) => item.id === id);
  if (!child) {
    return (
      <Page key="loading" title={t('children')}>
        <LoadState error={data ? new ApiError('user_not_found') : error} reload={reload} />
      </Page>
    );
  }
  return (
    <Page key="ready" title={child.displayName}>
      <Section title={t('courses')}>
        {child.courses.length === 0 && <p className="mt-2">{t('noCourses')}</p>}
        <CourseCards courses={child.courses} />
      </Section>
      <NextSessions child={id} ownPage />
      <NextTasks child={id} ownPage />
      <StudentRecord child={id} />
      <Section title={t('fees')}>
        <MyInvoices child={id} />
      </Section>
    </Page>
  );
}
