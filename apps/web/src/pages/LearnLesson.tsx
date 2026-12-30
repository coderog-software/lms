import type { LearnCourse, LearnLesson as Lesson } from '@coderog/contracts';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { api } from '../api';
import { FileList } from '../components/FileList';
import { RichText, Video } from '../components/RichText';
import { Button, buttonStyle, Card, ErrorMessage, LoadState, Page } from '../components/ui';
import { useAction, useLoad } from '../hooks';
import { Preview } from './LearnCourse';

export default function LearnLesson() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const { data: lesson, error, reload } = useLoad<Lesson>(`/learning/lessons/${id}`);
  if (!lesson) {
    return (
      <Page key="loading" title={t('courses')}>
        <LoadState error={error} reload={reload} />
        {error?.code === 'fees_unpaid' && (
          <p className="mt-4">
            <Link to="/fees" className={buttonStyle('main')}>
              {t('payFees')}
            </Link>
          </p>
        )}
      </Page>
    );
  }
  return (
    <Page key={lesson.id} title={lesson.title}>
      <div className="max-w-2xl">
        {lesson.videoUrl && <Video link={lesson.videoUrl} title={lesson.title} />}
        {lesson.body && (
          <div className="mt-6">
            <RichText text={lesson.body} />
          </div>
        )}
      </div>
      {lesson.files.length > 0 && (
        <Card title={t('files')}>
          <FileList files={lesson.files} />
        </Card>
      )}
      <Progress lesson={lesson} />
    </Page>
  );
}

/** Marking the lesson as complete, and the way to the next one. */
function Progress({ lesson }: { lesson: Lesson }) {
  const { t } = useTranslation();
  const path = `/learning/courses/${lesson.courseId}`;
  const { data: course, error, reload, setData } = useLoad<LearnCourse>(path);
  const mark = useAction(async (completed: boolean) => {
    if (!course) return;
    await api(completed ? 'PUT' : 'DELETE', `/learning/lessons/${lesson.id}/completion`);
    setData({
      ...course,
      modules: course.modules.map((module) => ({
        ...module,
        lessons: module.lessons.map((item) =>
          item.id === lesson.id ? { ...item, completed } : item,
        ),
      })),
    });
  });
  if (!course) return <LoadState error={error} reload={reload} />;
  const lessons = course.modules.flatMap((module) => module.lessons);
  const index = lessons.findIndex((item) => item.id === lesson.id);
  const [previous, next] = [lessons[index - 1], lessons[index + 1]];
  const completed = lessons[index]?.completed ?? false;
  return (
    <>
      {course.enrolled ? (
        <div className="mt-8 flex flex-wrap items-center gap-3">
          <p role="status" className={completed ? 'font-medium' : 'sr-only'}>
            {completed && `✓ ${t('lessonCompleted')}`}
          </p>
          <Button
            kind={completed ? 'plain' : 'main'}
            disabled={mark.busy}
            onClick={() => void mark.run(!completed)}
          >
            {t(completed ? 'markIncomplete' : 'markComplete')}
          </Button>
        </div>
      ) : (
        <Preview to={`/lessons/${lesson.id}`} />
      )}
      <ErrorMessage error={mark.error} />
      <div className="mt-6 flex max-w-2xl flex-wrap gap-3">
        {previous && (
          <Link to={`/learn/lessons/${previous.id}`} className={buttonStyle('plain')}>
            {t('previousLesson')}
          </Link>
        )}
        {next && (
          <Link
            to={`/learn/lessons/${next.id}`}
            className={buttonStyle(completed ? 'main' : 'plain')}
          >
            {t('nextLesson')}
          </Link>
        )}
        <Link to={`/learn/${course.id}`} className={buttonStyle('plain')}>
          {t('backToCourse', { name: course.title })}
        </Link>
      </div>
    </>
  );
}
