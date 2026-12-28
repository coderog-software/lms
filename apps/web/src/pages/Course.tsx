import type {
  CandidateList,
  CourseDetail,
  CoursePlaces,
  CourseStudent,
  CourseUpdate,
} from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { api } from '../api';
import { CourseFields, CoursePlace } from '../components/CourseFields';
import { CourseOutline } from '../components/CourseOutline';
import { CourseProgress } from '../components/CourseProgress';
import { PeoplePicker } from '../components/PeoplePicker';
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
      <Students course={course} />
      <Teachers course={course} reload={reload} />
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

function Students({ course }: { course: CourseDetail }) {
  const { t } = useTranslation();
  const [adding, setAdding] = useState(false);
  const path = `/courses/${course.id}/students`;
  const list = useMore<CourseStudent>(`${path}?`);
  const { data, error, reload } = list;
  const remove = useAction(async (id: string) => {
    await api('DELETE', `${path}/${id}`);
    reload();
  });
  return (
    <Card title={t('students')}>
      {!data ? (
        <LoadState error={error} reload={reload} />
      ) : data.items.length === 0 ? (
        <p>{t('noStudents')}</p>
      ) : (
        <ul className="divide-y divide-slate-200">
          {data.items.map((student) => (
            <li key={student.id} className="py-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="min-w-0 break-words">
                  <bdi className="font-medium">{student.displayName}</bdi>{' '}
                  <bdi className="text-sm text-slate-600">{student.contact}</bdi>
                </span>
                {course.can.enroll && (
                  <ConfirmButton
                    label={t('remove')}
                    busy={remove.busy}
                    onConfirm={() => void remove.run(student.id)}
                  />
                )}
              </div>
              <CourseProgress done={student.completed} total={student.lessons} />
            </li>
          ))}
        </ul>
      )}
      <More list={list} />
      <ErrorMessage error={remove.error} />
      {course.can.enroll &&
        (adding ? (
          <PeoplePicker<CandidateList>
            path={(search) => `/courses/${course.id}/candidates?kind=student&search=${search}`}
            choices={({ items }) => items}
            onAdd={async (id) => {
              await api('POST', path, { userIds: [id] });
              reload();
            }}
          />
        ) : (
          <div className="mt-3">
            <Button onClick={() => setAdding(true)}>{t('addStudents')}</Button>
          </div>
        ))}
    </Card>
  );
}

function Teachers({ course, reload }: { course: CourseDetail; reload: () => void }) {
  const { t } = useTranslation();
  const [adding, setAdding] = useState(false);
  const path = `/courses/${course.id}/teachers`;
  const remove = useAction(async (id: string) => {
    await api('DELETE', `${path}/${id}`);
    reload();
  });
  return (
    <Card title={t('teachers')}>
      {course.teachers.length === 0 && <p>{t('noTeachers')}</p>}
      <ul className="divide-y divide-slate-200">
        {course.teachers.map((teacher) => (
          <li key={teacher.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
            <bdi>{teacher.displayName}</bdi>
            {course.can.manage && (
              <ConfirmButton
                label={t('remove')}
                busy={remove.busy}
                onConfirm={() => void remove.run(teacher.id)}
              />
            )}
          </li>
        ))}
      </ul>
      <ErrorMessage error={remove.error} />
      {course.can.manage &&
        (adding ? (
          <PeoplePicker<CandidateList>
            path={(search) => `/courses/${course.id}/candidates?kind=teacher&search=${search}`}
            choices={({ items }) => items}
            onAdd={async (id) => {
              await api('PUT', `${path}/${id}`);
              reload();
            }}
          />
        ) : (
          <div className="mt-3">
            <Button onClick={() => setAdding(true)}>{t('addTeachers')}</Button>
          </div>
        ))}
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
