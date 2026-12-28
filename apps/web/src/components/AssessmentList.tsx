import type { AssessmentDetail, AssessmentKind, AssessmentSummary } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { api } from '../api';
import { useAction, useDateTime, useMore } from '../hooks';
import { Button, Field, Form, LoadState, More, Select } from './ui';

/** Assignments and quizzes, for the people who run them. */
export function AssessmentList({ query, empty }: { query: string; empty: string }) {
  const { t } = useTranslation();
  const dateTime = useDateTime();
  const list = useMore<AssessmentSummary>(`/assessments?${query}`);
  const { data, error, reload } = list;
  if (!data) return <LoadState error={error} reload={reload} />;
  if (data.items.length === 0) return <p>{empty}</p>;
  return (
    <>
      <ul className="divide-y divide-slate-200">
        {data.items.map((item) => (
          <li key={item.id} className="py-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <Link
                to={`/assessments/${item.id}`}
                className="min-w-0 py-1 font-semibold break-words underline"
              >
                <bdi>{item.title}</bdi>
              </Link>
              {item.toMark > 0 ? (
                <Link to={`/assessments/${item.id}/results`} className="py-1 font-medium underline">
                  {t('toMarkCount', { number: item.toMark })}
                </Link>
              ) : (
                !item.published && (
                  <span className="text-sm text-slate-600">{t('status.draft')}</span>
                )
              )}
            </div>
            <p className="flex flex-wrap gap-x-4 text-sm text-slate-600">
              <span>{t(`assessmentKind.${item.kind}`)}</span>
              <bdi>{[item.courseTitle, item.className].filter(Boolean).join(' · ')}</bdi>
              {item.dueAt && <span>{t('dueAt', { time: dateTime(item.dueAt) })}</span>}
            </p>
          </li>
        ))}
      </ul>
      <More list={list} />
    </>
  );
}

/** Gives it a name first. Everything else is on its own page. */
export function AddAssessment({
  courseId,
  classId = null,
}: {
  courseId: string;
  classId?: string | null;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<AssessmentKind>('assignment');
  const [title, setTitle] = useState('');
  const { run, ...state } = useAction(async () => {
    const input = { courseId, classId, kind, title };
    const { id } = await api<AssessmentDetail>('POST', '/assessments', input);
    await navigate(`/assessments/${id}`);
  });
  if (!open) {
    return (
      <div className="mt-4">
        <Button onClick={() => setOpen(true)}>{t('addTask')}</Button>
      </div>
    );
  }
  return (
    <div className="mt-4 rounded border border-slate-200 bg-slate-50 p-4">
      <Form onSubmit={() => void run()} submit={t('addTask')} {...state}>
        <Select
          label={t('kind')}
          autoFocus
          value={kind}
          onChange={(event) => setKind(event.target.value as AssessmentKind)}
        >
          <option value="assignment">{t('assessmentKind.assignment')}</option>
          <option value="quiz">{t('assessmentKind.quiz')}</option>
        </Select>
        <Field
          label={t('courseTitle')}
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          required
          maxLength={200}
        />
      </Form>
    </div>
  );
}
