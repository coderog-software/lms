import type {
  ChildList,
  CourseFeeList,
  MyCourse,
  MyCourseList,
  PublicCourse,
  PublicCourseList,
} from '@coderog/contracts';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { api } from '../api';
import { useAction, useLoad } from '../hooks';
import { FeePrice } from './FeePrice';
import { CourseProgress } from './CourseProgress';
import { MyClasses, NextSessions } from './HomeClasses';
import { NextTasks } from './Tasks';
import { Button, ErrorMessage, LoadState } from './ui';

const LIST = 'mt-3 grid gap-4 sm:grid-cols-2';
const ITEM = 'rounded-lg border border-slate-200 bg-white p-4';

export function MyCourses() {
  const { t } = useTranslation();
  const { data, error, reload } = useLoad<MyCourseList>('/learning/courses');
  return (
    <section className="mt-6">
      <h2 className="text-lg font-semibold">{t('myCourses')}</h2>
      {!data ? (
        <LoadState error={error} reload={reload} />
      ) : (
        <>
          {data.items.length === 0 && <p className="mt-2">{t('noMyCourses')}</p>}
          <CourseCards courses={data.items} link />
          <OpenCourses joined={data.items.map((course) => course.id)} />
        </>
      )}
    </section>
  );
}

/** Courses that a student can join without asking. */
function OpenCourses({ joined }: { joined: string[] }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { data } = useLoad<PublicCourseList>('/site/courses');
  const fees = useLoad<CourseFeeList>('/learning/course-fees');
  const join = useAction(async (id: string) => {
    await api('POST', `/learning/courses/${id}/enrollment`);
    await navigate(`/learn/${id}`);
  });
  const open = data?.items.filter(({ id, selfEnroll }) => selfEnroll && !joined.includes(id)) ?? [];
  if (open.length === 0) return null;
  return (
    <>
      <h2 className="mt-8 text-lg font-semibold">{t('moreCourses')}</h2>
      <ul className={LIST}>
        {open.map((course) => (
          <PublicCard key={course.id} course={course}>
            <FeePrice
              fees={fees.data?.items.filter(({ courseId }) => courseId === course.id) ?? []}
            />
            <div className="mt-3">
              <Button disabled={join.busy} onClick={() => void join.run(course.id)}>
                {t('join', { name: course.title })}
              </Button>
            </div>
          </PublicCard>
        ))}
      </ul>
      <ErrorMessage error={join.error} />
    </>
  );
}

export function Children() {
  const { t } = useTranslation();
  const { data, error, reload } = useLoad<ChildList>('/learning/children');
  return (
    <section className="mt-6">
      <h2 className="text-lg font-semibold">{t('children')}</h2>
      {!data ? (
        <LoadState error={error} reload={reload} />
      ) : data.items.length === 0 ? (
        <p className="mt-2">{t('noChildren')}</p>
      ) : (
        data.items.map((child) => (
          <section key={child.id} className="mt-4">
            <h3 className="font-semibold">
              <Link to={`/children/${child.id}`} className="inline-block py-1 underline">
                <bdi>{child.displayName}</bdi>
              </Link>
            </h3>
            {child.courses.length === 0 && <p className="mt-2">{t('noCourses')}</p>}
            <CourseCards courses={child.courses} />
            <NextSessions child={child.id} />
            <NextTasks child={child.id} />
            <MyClasses child={child.id} />
          </section>
        ))
      )}
    </section>
  );
}

export function CourseCards({ courses, link = false }: { courses: MyCourse[]; link?: boolean }) {
  const { t } = useTranslation();
  if (courses.length === 0) return null;
  return (
    <ul className={LIST}>
      {courses.map((course) => (
        <li key={course.id} className={ITEM}>
          {link ? (
            <Link to={`/learn/${course.id}`} className="inline-block py-1 font-semibold underline">
              <bdi>{course.title}</bdi>
            </Link>
          ) : (
            <bdi className="font-semibold">{course.title}</bdi>
          )}
          {course.subject && (
            <p className="text-sm text-slate-600">
              <bdi>{course.subject}</bdi>
            </p>
          )}
          <CourseProgress done={course.completed} total={course.lessons} />
          {course.locked && <p className="mt-2 text-sm font-medium">{t('lessonsLocked')}</p>}
        </li>
      ))}
    </ul>
  );
}

/** For visitors. Shows nothing when there is nothing to show. */
export function PublicCourses() {
  const { t } = useTranslation();
  const { data } = useLoad<PublicCourseList>('/site/courses');
  if (!data || data.items.length === 0) return null;
  return (
    <section className="mt-8">
      <h2 className="text-lg font-semibold">{t('courses')}</h2>
      <ul className={LIST}>
        {data.items.map((course) => (
          <PublicCard key={course.id} course={course}>
            {course.selfEnroll && <p className="mt-2 text-sm">{t('signInToJoin')}</p>}
          </PublicCard>
        ))}
      </ul>
    </section>
  );
}

function PublicCard({ course, children }: { course: PublicCourse; children: React.ReactNode }) {
  const { t } = useTranslation();
  return (
    <li className={ITEM}>
      <h3 className="font-semibold">
        <bdi>{course.title}</bdi>
      </h3>
      <p className="text-sm text-slate-600">
        {course.subject && (
          <>
            <bdi>{course.subject}</bdi> ·{' '}
          </>
        )}
        {t('lessonCount', { number: course.lessons })}
      </p>
      {course.summary && (
        <p dir="auto" className="mt-2 break-words whitespace-pre-line">
          {course.summary}
        </p>
      )}
      {children}
    </li>
  );
}
