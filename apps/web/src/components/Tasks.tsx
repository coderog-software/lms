import type { Task, TaskList } from '@coderog/contracts';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { useDateTime, useLoad, usePoints } from '../hooks';

const BOX = 'mt-3 max-w-2xl divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white';

/** Assignments and quizzes of one student. Parents see them without links. */
export function Tasks({ items, link = true }: { items: Task[]; link?: boolean }) {
  const { t } = useTranslation();
  const points = usePoints();
  return (
    <ul className={BOX}>
      {items.map((task) => (
        <li key={task.id} className="p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            {link ? (
              <Link
                to={`/tasks/${task.id}`}
                className="min-w-0 py-1 font-semibold break-words underline"
              >
                <bdi>{task.title}</bdi>
              </Link>
            ) : (
              <bdi className="min-w-0 font-semibold break-words">{task.title}</bdi>
            )}
            <span className="text-sm font-medium">
              {task.points === null
                ? t(`taskState.${task.state}`)
                : points(task.points, task.maxPoints)}
            </span>
          </div>
          <p className="flex flex-wrap gap-x-4 text-sm text-slate-600">
            <span>{t(`assessmentKind.${task.kind}`)}</span>
            <bdi>{[task.courseTitle, task.className].filter(Boolean).join(' · ')}</bdi>
            <TaskDates task={task} />
          </p>
        </li>
      ))}
    </ul>
  );
}

export function TaskDates({ task }: { task: Pick<Task, 'state' | 'opensAt' | 'dueAt'> }) {
  const { t } = useTranslation();
  const dateTime = useDateTime();
  return (
    <>
      {task.state === 'upcoming' && task.opensAt && (
        <span>{t('opensAt', { time: dateTime(task.opensAt) })}</span>
      )}
      {task.dueAt && <span>{t('dueAt', { time: dateTime(task.dueAt) })}</span>}
    </>
  );
}

/** The most urgent ones, on the first page. Shows nothing when there are none. */
export function NextTasks({ child, ownPage = false }: { child?: string; ownPage?: boolean }) {
  const { t } = useTranslation();
  const { data } = useLoad<TaskList>(
    child ? `/learning/children/${child}/assessments` : '/learning/assessments',
  );
  const items = data?.items.slice(0, ownPage ? 20 : 5) ?? [];
  if (items.length === 0) return null;
  const small = child && !ownPage;
  const Heading = small ? 'h4' : 'h2';
  return (
    <section className="mt-6 max-w-2xl">
      <Heading className={small ? 'font-semibold' : 'text-lg font-semibold'}>{t('tasks')}</Heading>
      <Tasks items={items} link={!child} />
      {!child && (
        <Link to="/tasks" className="mt-2 inline-block py-2 underline">
          {t('allTasks')}
        </Link>
      )}
    </section>
  );
}

/** Those of one course. */
export function CourseTasks({ courseId }: { courseId: string }) {
  const { t } = useTranslation();
  const { data } = useLoad<TaskList>(`/learning/assessments?courseId=${courseId}`);
  if (!data || data.items.length === 0) return null;
  return (
    <section className="mt-8">
      <h2 className="text-lg font-semibold">{t('tasks')}</h2>
      <Tasks items={data.items} />
    </section>
  );
}
