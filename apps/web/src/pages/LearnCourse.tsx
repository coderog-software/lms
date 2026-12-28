import type { LearnCourse as Course } from '@coderog/contracts';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { CourseProgress } from '../components/CourseProgress';
import { CourseTasks } from '../components/Tasks';
import { buttonStyle, Card, LoadState, Page } from '../components/ui';
import { useLoad } from '../hooks';

export default function LearnCourse() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const { data: course, error, reload } = useLoad<Course>(`/learning/courses/${id}`);
  if (!course) {
    return (
      <Page key="loading" title={t('courses')}>
        <LoadState error={error} reload={reload} />
      </Page>
    );
  }
  const lessons = course.modules.flatMap((module) => module.lessons);
  return (
    <Page key="ready" title={course.title}>
      {course.subject && (
        <p className="text-slate-600">
          <bdi>{course.subject}</bdi>
        </p>
      )}
      {course.summary && (
        <p dir="auto" className="mt-3 max-w-prose break-words whitespace-pre-line">
          {course.summary}
        </p>
      )}
      {course.enrolled ? (
        <div className="max-w-2xl">
          <CourseProgress
            done={lessons.filter((lesson) => lesson.completed).length}
            total={lessons.length}
          />
        </div>
      ) : (
        <Preview to={`/courses/${course.id}`} />
      )}
      {course.enrolled && <CourseTasks courseId={course.id} />}
      {lessons.length === 0 && <p className="mt-6">{t('noLessons')}</p>}
      {course.modules.map((module) => (
        <Card key={module.id} title={module.title}>
          <ol className="divide-y divide-slate-200">
            {module.lessons.map((lesson) => (
              <li key={lesson.id}>
                <Link
                  to={`/learn/lessons/${lesson.id}`}
                  className="flex min-h-11 items-center gap-3 py-2 underline"
                >
                  <span aria-hidden="true">{lesson.completed ? '✓' : '○'}</span>
                  <span className="min-w-0 break-words">
                    <bdi>{lesson.title}</bdi>
                    {lesson.completed && <span className="sr-only"> ({t('done')})</span>}
                  </span>
                </Link>
              </li>
            ))}
          </ol>
        </Card>
      ))}
    </Page>
  );
}

/** Tells the people who run a course that they are only looking at it. */
export function Preview({ to }: { to: string }) {
  const { t } = useTranslation();
  return (
    <div className="mt-4 flex max-w-2xl flex-wrap items-center justify-between gap-3 rounded border border-slate-300 bg-slate-100 p-3">
      <p>{t('previewNotice')}</p>
      <Link to={to} className={buttonStyle('plain')}>
        {t('backToEditing')}
      </Link>
    </div>
  );
}
