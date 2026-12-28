import { isStaff, type TaskList } from '@coderog/contracts';
import { useTranslation } from 'react-i18next';
import { AssessmentList } from '../components/AssessmentList';
import { Tasks } from '../components/Tasks';
import { Card, LoadState, Page } from '../components/ui';
import { useLoad } from '../hooks';
import { useMember } from '../session';

/** What I have to do as a student, and what I have to mark as a teacher. */
export default function TasksPage() {
  const { t } = useTranslation();
  const roles = useMember()?.assignments ?? [];
  const staff = isStaff(roles);
  const student = !staff || roles.some(({ preset }) => preset === 'student');
  return (
    <Page title={t('tasks')}>
      {staff && (
        <Card title={t('toMark')}>
          <AssessmentList query="toMark=true" empty={t('nothingToMark')} />
        </Card>
      )}
      {staff && (
        <Card title={t('allTasks')}>
          <AssessmentList query="limit=20" empty={t('noTasks')} />
        </Card>
      )}
      {student && <Mine />}
    </Page>
  );
}

function Mine() {
  const { t } = useTranslation();
  const { data, error, reload } = useLoad<TaskList>('/learning/assessments');
  if (!data) return <LoadState error={error} reload={reload} />;
  if (data.items.length === 0) return <p className="mt-6">{t('noTasks')}</p>;
  return <Tasks items={data.items} />;
}
