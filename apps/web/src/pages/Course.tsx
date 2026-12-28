import type {
  ClassSummary,
  CourseDetail,
  CoursePlaces,
  CourseStudent,
  CourseUpdate,
} from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { api } from '../api';
import { AddAssessment, AssessmentList } from '../components/AssessmentList';
import { CourseCertificates } from '../components/CourseCertificates';
import { ClassList } from '../components/ClassList';
import { CourseFields, CoursePlace } from '../components/CourseFields';
import { CourseOutline } from '../components/CourseOutline';
import { CourseProgress } from '../components/CourseProgress';
import { PersonList } from '../components/PersonList';
import {
  Button,
  buttonStyle,
  Card,
  Checkbox,
  ConfirmButton,
  ErrorMessage,
  Form,
  LoadState,
  More,
  Page,
  Success,
} from '../components/ui';
import { useAction, useLoad, useMore } from '../hooks';
import { useCan } from '../session';

interface Props {
  course: CourseDetail;
  onChange: (course: CourseDetail) => void;
}

export default function Course() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const { data: course, error, reload, setData } = useLoad<CourseDetail>(`/courses/${id}`);
  if (!course) {
    return (
      <Page key="loading" title={t('courses')}>
        <LoadState error={error} reload={reload} />
      </Page>
    );
  }
  return (
    <Page key="ready" title={course.title}>
      <State course={course} onChange={setData} />
      {course.can.edit && <CourseOutline course={course} onChange={setData} />}
      {course.can.edit && (
        <Card title={t('tasks')}>
          <AssessmentList query={`courseId=${id}`} empty={t('noTasks')} />
          <AddAssessment courseId={id} />
          <div className="mt-4 flex flex-wrap gap-3">
            <Link to={`/courses/${id}/questions`} className={buttonStyle('plain')}>
              {t('questionBank')}
            </Link>
            <Link to={`/courses/${id}/grades`} className={buttonStyle('plain')}>
              {t('grades')}
            </Link>
            <Link to={`/comments?course=${id}`} className={buttonStyle('plain')}>
              {t('reportComments')}
            </Link>
          </div>
        </Card>
      )}
      <Classes course={course} />
      <Students course={course} />
      <Teachers course={course} reload={reload} />
      {course.can.edit && <CourseCertificates courseId={id} />}
      {course.can.edit && <Settings course={course} onChange={setData} />}
    </Page>
  );
}

function State({ course, onChange }: Props) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { run, busy, error } = useAction(async (status: CourseDetail['status'] | 'delete') => {
    if (status === 'delete') {
      await api('DELETE', `/courses/${course.id}`);
      await navigate('/courses', { replace: true });
    } else {
      onChange(await api<CourseDetail>('PATCH', `/courses/${course.id}`, { status }));
    }
  });
  return (
    <>
      <p className="mt-2 max-w-prose text-slate-700">
        <strong>{t(`status.${course.status}`)}.</strong> {t(`courseHint.${course.status}`)}
      </p>
      {course.can.edit && (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          {course.status !== 'published' && (
            <Button kind="main" disabled={busy} onClick={() => void run('published')}>
              {t('publish')}
            </Button>
          )}
          <Link to={`/learn/${course.id}`} className={buttonStyle('plain')}>
            {t('viewAsStudent')}
          </Link>
          {course.status === 'published' ? (
            <ConfirmButton
              key="archive"
              label={t('archive')}
              busy={busy}
              onConfirm={() => void run('archived')}
            />
          ) : (
            <ConfirmButton
              key="delete"
              label={t('deleteCourse')}
              busy={busy}
              onConfirm={() => void run('delete')}
            />
          )}
        </div>
      )}
      <ErrorMessage error={error} />
    </>
  );
}

function Classes({ course }: { course: CourseDetail }) {
  const { t } = useTranslation();
  const list = useMore<ClassSummary>(`/classes?courseId=${course.id}`);
  return (
    <Card title={t('classes')}>
      <ClassList list={list} empty={t('noClasses')} />
      {course.can.edit && course.status !== 'archived' && (
        <div className="mt-4">
          <Link to={`/courses/${course.id}/classes/new`} className={buttonStyle('plain')}>
            {t('addClass')}
          </Link>
        </div>
      )}
    </Card>
  );
}

function Students({ course }: { course: CourseDetail }) {
  const { t } = useTranslation();
  const path = `/courses/${course.id}/students`;
  const list = useMore<CourseStudent>(`${path}?`);
  const { data, error, reload } = list;
  return (
    <Card title={t('students')}>
      {data ? (
        <PersonList
          people={data.items}
          path={path}
          candidates={course.can.enroll ? `/courses/${course.id}/candidates?kind=student` : null}
          labels={{ none: t('noStudents'), add: t('addStudents') }}
          onAdd={(id) => api('POST', path, { userIds: [id] })}
          reload={reload}
        >
          {(student) => <CourseProgress done={student.completed} total={student.lessons} />}
        </PersonList>
      ) : (
        <LoadState error={error} reload={reload} />
      )}
      <More list={list} />
    </Card>
  );
}

function Teachers({ course, reload }: { course: CourseDetail; reload: () => void }) {
  const { t } = useTranslation();
  const path = `/courses/${course.id}/teachers`;
  return (
    <Card title={t('teachers')}>
      <PersonList
        people={course.teachers}
        path={path}
        candidates={course.can.manage ? `/courses/${course.id}/candidates?kind=teacher` : null}
        labels={{ none: t('noTeachers'), add: t('addTeachers') }}
        onAdd={(id) => api('PUT', `${path}/${id}`)}
        reload={reload}
      />
    </Card>
  );
}

function Settings({ course, onChange }: Props) {
  const { t } = useTranslation();
  const can = useCan();
  const [input, setInput] = useState({
    title: course.title,
    subject: course.subject,
    summary: course.summary,
    orgUnitId: course.orgUnitId,
    listed: course.listed,
    selfEnroll: course.selfEnroll,
  });
  const [done, setDone] = useState(false);
  const { run, ...state } = useAction(async () => {
    setDone(false);
    const update: CourseUpdate = input;
    onChange(await api<CourseDetail>('PATCH', `/courses/${course.id}`, update));
    setDone(true);
  });
  return (
    <Card title={t('courseDetails')}>
      <Form onSubmit={() => void run()} submit={t('save')} {...state}>
        <CourseFields value={input} onChange={setInput} />
        {course.can.manage && can('courses.create') && (
          <Place
            value={input.orgUnitId}
            onChange={(orgUnitId) => setInput({ ...input, orgUnitId })}
          />
        )}
        <div className="mt-4">
          <Checkbox
            label={t('listed')}
            checked={input.listed}
            onChange={({ target }) =>
              setInput({
                ...input,
                listed: target.checked,
                // Students find a course to join on the first page.
                selfEnroll: input.selfEnroll && target.checked,
              })
            }
          />
          {input.listed && (
            <Checkbox
              label={t('selfEnroll')}
              checked={input.selfEnroll}
              onChange={({ target }) => setInput({ ...input, selfEnroll: target.checked })}
            />
          )}
        </div>
      </Form>
      <Success>{done && t('saved')}</Success>
    </Card>
  );
}

function Place(props: { value: string | null; onChange: (orgUnitId: string | null) => void }) {
  const { data } = useLoad<CoursePlaces>('/courses/places');
  return data ? <CoursePlace places={data} {...props} /> : null;
}
