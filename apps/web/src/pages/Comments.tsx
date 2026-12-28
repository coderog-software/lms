import type { CourseReport, TermList } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { api } from '../api';
import { Form, LIST, LoadState, More, Page, Select, Success, TextArea } from '../components/ui';
import { useAction, useLoad, useMore, usePercentage } from '../hooks';

type Student = CourseReport['items'][number];

/** What teachers write about their students on the report cards of a term. */
export default function Comments() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const courseId = params.get('course') ?? '';
  const classId = params.get('class') ?? '';
  const [chosen, setChosen] = useState('');
  const { data, error, reload } = useLoad<TermList>('/terms');
  const open = data?.items.filter(({ status }) => status === 'open') ?? [];
  const term = open.find(({ id }) => id === chosen) ?? open[0];
  return (
    <Page title={t('reportComments')}>
      <p className="mt-2">
        <Link to={classId ? `/classes/${classId}` : `/courses/${courseId}`} className="underline">
          {t('back')}
        </Link>
      </p>
      {!data ? (
        <LoadState error={error} reload={reload} />
      ) : !term ? (
        <p className="mt-4 max-w-prose">{t('noOpenTerm')}</p>
      ) : (
        <>
          <div className="max-w-sm">
            <Select
              label={t('term')}
              value={term.id}
              onChange={(event) => setChosen(event.target.value)}
            >
              {open.map(({ id, title, orgUnitName }) => (
                <option key={id} value={id}>
                  {[title, orgUnitName].filter(Boolean).join(' · ')}
                </option>
              ))}
            </Select>
          </div>
          <Students
            key={term.id}
            path={`/terms/${term.id}/comments`}
            courseId={courseId}
            classId={classId}
          />
        </>
      )}
    </Page>
  );
}

function Students({
  path,
  courseId,
  classId,
}: {
  path: string;
  courseId: string;
  classId: string;
}) {
  const { t } = useTranslation();
  const list = useMore<Student>(
    `${path}?courseId=${courseId}${classId ? `&classId=${classId}` : ''}`,
  );
  if (!list.data) return <LoadState error={list.error} reload={list.reload} />;
  if (list.data.items.length === 0) return <p className="mt-4">{t('noStudents')}</p>;
  return (
    <>
      <ul className={`${LIST} max-w-2xl`}>
        {list.data.items.map((student) => (
          <Write key={student.id} path={path} courseId={courseId} student={student} />
        ))}
      </ul>
      <More list={list} />
    </>
  );
}

function Write({ path, courseId, student }: { path: string; courseId: string; student: Student }) {
  const { t } = useTranslation();
  const percentage = usePercentage();
  const [saved, setSaved] = useState(student.comment);
  const [comment, setComment] = useState(student.comment);
  const [done, setDone] = useState(false);
  const { run, ...state } = useAction(async () => {
    await api('PUT', path, { courseId, studentId: student.id, comment });
    setSaved(comment);
    setDone(true);
  });
  return (
    <li className="p-4">
      <h2 className="font-semibold break-words">
        <bdi>{student.displayName}</bdi>
      </h2>
      <p className="flex flex-wrap gap-x-4 text-sm text-slate-700">
        <span>
          {t('averageResult')}: {percentage(student.percent)} <bdi>{student.grade}</bdi>
        </span>
        <span>
          {t('attendance')}: {t('attendanceCounts', { ...student.attendance })}
        </span>
      </p>
      <Form
        onSubmit={() => void run()}
        submit={t('save')}
        {...state}
        busy={state.busy || comment === saved}
      >
        <TextArea
          label={t('commentOn', { name: student.displayName })}
          rows={2}
          value={comment}
          onChange={(event) => {
            setDone(false);
            setComment(event.target.value);
          }}
          maxLength={1000}
        />
      </Form>
      <Success>{done && t('saved')}</Success>
    </li>
  );
}
