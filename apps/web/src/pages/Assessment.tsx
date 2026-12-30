import { type AssessmentDetail, type AssessmentUpdate, GRADE_FROM } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { api } from '../api';
import { FileEditor } from '../components/FileEditor';
import { MomentField } from '../components/MomentField';
import { QuizQuestions } from '../components/Questions';
import {
  Button,
  buttonStyle,
  Card,
  Checkbox,
  ConfirmButton,
  ErrorMessage,
  Field,
  Form,
  LoadState,
  Page,
  Select,
  Success,
  TextArea,
} from '../components/ui';
import { useAction, useLoad, usePoints } from '../hooks';

interface Props {
  task: AssessmentDetail;
  onChange: (task: AssessmentDetail) => void;
}

/** One assignment or quiz, for the people who run it. */
export default function Assessment() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const { data: task, error, reload, setData } = useLoad<AssessmentDetail>(`/assessments/${id}`);
  if (!task) {
    return (
      <Page key="loading" title={t('tasks')}>
        <LoadState error={error} reload={reload} />
      </Page>
    );
  }
  return (
    <Page key={task.id} title={task.title}>
      <State task={task} onChange={setData} />
      {task.kind === 'quiz' && <QuizQuestions quiz={task} onChange={setData} />}
      <Settings task={task} onChange={setData} />
      <Card title={t('files')}>
        <FileEditor
          owner={`/assessments/${task.id}`}
          files={task.files}
          onChange={(files) => setData({ ...task, files })}
        />
      </Card>
    </Page>
  );
}

function State({ task, onChange }: Props) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const points = usePoints();
  const { run, busy, error } = useAction(async (what: 'publish' | 'hide' | 'delete') => {
    if (what === 'delete') {
      await api('DELETE', `/assessments/${task.id}`);
      await navigate(task.classId ? `/classes/${task.classId}` : `/courses/${task.courseId}`, {
        replace: true,
      });
    } else {
      const input: AssessmentUpdate = { published: what === 'publish' };
      onChange(await api<AssessmentDetail>('PATCH', `/assessments/${task.id}`, input));
    }
  });
  return (
    <>
      <p className="mt-1 flex flex-wrap gap-x-4 text-slate-600">
        <span>{t(`assessmentKind.${task.kind}`)}</span>
        <Link
          to={task.classId ? `/classes/${task.classId}` : `/courses/${task.courseId}`}
          className="underline"
        >
          <bdi>{[task.courseTitle, task.className].filter(Boolean).join(' · ')}</bdi>
        </Link>
        <span>{points(task.maxPoints)}</span>
      </p>
      <p className="mt-3 max-w-prose">
        <strong>{t(task.published ? 'status.published' : 'status.draft')}.</strong>{' '}
        {t(task.published ? 'taskPublishedHint' : 'taskDraftHint')}
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        {!task.published && (
          <Button kind="main" disabled={busy} onClick={() => void run('publish')}>
            {t('publish')}
          </Button>
        )}
        {task.published && (
          <Link to={`/assessments/${task.id}/results`} className={buttonStyle('main')}>
            {t('results')}
          </Link>
        )}
        {task.published && task.kind === 'quiz' && (
          <Link to={`/assessments/${task.id}/statistics`} className={buttonStyle('plain')}>
            {t('statistics')}
          </Link>
        )}
        {!task.started && task.published && (
          <Button disabled={busy} onClick={() => void run('hide')}>
            {t('backToDraft')}
          </Button>
        )}
        {!task.started && (
          <ConfirmButton label={t('delete')} busy={busy} onConfirm={() => void run('delete')} />
        )}
      </div>
      <ErrorMessage error={error} />
    </>
  );
}

function Settings({ task, onChange }: Props) {
  const { t } = useTranslation();
  const quiz = task.kind === 'quiz';
  const [input, setInput] = useState(() => ({
    title: task.title,
    body: task.body,
    opensAt: task.opensAt,
    dueAt: task.dueAt,
    acceptLate: task.acceptLate,
    maxPoints: task.maxPoints,
    timeLimitMinutes: task.timeLimitMinutes,
    maxAttempts: task.maxAttempts,
    shuffle: task.shuffle,
    showResults: task.showResults,
    showAnswers: task.showAnswers,
    mode: task.mode,
    accessCode: task.accessCode,
    oneAtATime: task.oneAtATime,
    watch: task.watch,
    gradeFrom: task.gradeFrom,
    passPercent: task.passPercent,
    penaltyPercent: task.penaltyPercent,
  }));
  const change = (part: Partial<typeof input>) => {
    setDone(false);
    setInput((before) => ({ ...before, ...part }));
  };
  const [done, setDone] = useState(false);
  const { run, ...state } = useAction(async () => {
    setDone(false);
    const { maxPoints, ...rest } = input;
    const update: AssessmentUpdate = quiz ? rest : { ...rest, maxPoints };
    onChange(await api<AssessmentDetail>('PATCH', `/assessments/${task.id}`, update));
    setDone(true);
  });
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone.replaceAll('_', ' ');
  return (
    <Card title={t('settings')}>
      <Form onSubmit={() => void run()} submit={t('save')} {...state}>
        <Field
          label={t('courseTitle')}
          value={input.title}
          onChange={(event) => change({ title: event.target.value })}
          required
          maxLength={200}
        />
        <TextArea
          label={t('instructions')}
          hint={t('lessonTextHint')}
          rows={6}
          maxLength={20_000}
          value={input.body}
          onChange={(event) => change({ body: event.target.value })}
        />
        <p className="mt-6 text-sm text-slate-600">{t('timesIn', { zone })}</p>
        <MomentField
          label={t('opens')}
          hint={t('opensHint')}
          value={input.opensAt}
          onChange={(opensAt) => change({ opensAt })}
        />
        <MomentField
          label={t('closes')}
          hint={t('closesHint')}
          value={input.dueAt}
          onChange={(dueAt) => change({ dueAt })}
        />
        {quiz ? (
          <>
            <Select
              label={t('mode')}
              value={input.mode}
              onChange={(event) => change({ mode: event.target.value as typeof input.mode })}
            >
              <option value="exam">{t('mode.exam')}</option>
              <option value="practice">{t('mode.practice')}</option>
            </Select>
            <Field
              label={t('timeLimitMinutes')}
              hint={t('timeLimitHint')}
              type="number"
              min={1}
              max={1440}
              value={input.timeLimitMinutes ?? ''}
              onChange={(event) => change({ timeLimitMinutes: Number(event.target.value) || null })}
            />
            <Field
              label={t('attempts')}
              type="number"
              min={1}
              max={20}
              value={input.maxAttempts || ''}
              onChange={(event) => change({ maxAttempts: Number(event.target.value) })}
              required
            />
            {input.maxAttempts > 1 && (
              <Select
                label={t('attemptCounts')}
                value={input.gradeFrom}
                onChange={(event) =>
                  change({ gradeFrom: event.target.value as typeof input.gradeFrom })
                }
              >
                {GRADE_FROM.map((from) => (
                  <option key={from} value={from}>
                    {t(`attemptCounts.${from}`)}
                  </option>
                ))}
              </Select>
            )}
            <Field
              label={t('passPercent')}
              hint={t('passPercentHint')}
              type="number"
              min={1}
              max={100}
              value={input.passPercent ?? ''}
              onChange={(event) => change({ passPercent: Number(event.target.value) || null })}
            />
            <Field
              label={t('penaltyPercent')}
              hint={t('penaltyPercentHint')}
              type="number"
              min={0}
              max={100}
              step={0.01}
              value={Number.isNaN(input.penaltyPercent) ? '' : input.penaltyPercent}
              onChange={(event) => change({ penaltyPercent: event.target.valueAsNumber })}
              required
            />
            <Field
              label={t('accessCode')}
              hint={t('accessCodeHint')}
              autoComplete="off"
              value={input.accessCode}
              maxLength={50}
              onChange={(event) => change({ accessCode: event.target.value })}
            />
            <Select
              label={t('showResults')}
              value={input.showResults}
              onChange={(event) =>
                change({ showResults: event.target.value as typeof input.showResults })
              }
            >
              <option value="at_once">{t('showResults.at_once')}</option>
              <option value="after_due">{t('showResults.after_due')}</option>
            </Select>
            <div className="mt-4">
              <Checkbox
                label={t('showAnswers')}
                checked={input.showAnswers}
                onChange={(event) => change({ showAnswers: event.target.checked })}
              />
              <Checkbox
                label={t('shuffle')}
                checked={input.shuffle}
                onChange={(event) => change({ shuffle: event.target.checked })}
              />
              <Checkbox
                label={t('oneAtATime')}
                checked={input.oneAtATime}
                onChange={(event) => change({ oneAtATime: event.target.checked })}
              />
              <Checkbox
                label={t('watch')}
                checked={input.watch}
                onChange={(event) => change({ watch: event.target.checked })}
              />
              <p className="ps-8 text-sm text-slate-600">{t('watchHint')}</p>
            </div>
          </>
        ) : (
          <>
            <Field
              label={t('maxPoints')}
              type="number"
              min={0}
              max={1000}
              step={0.25}
              value={Number.isNaN(input.maxPoints) ? '' : input.maxPoints}
              onChange={(event) => change({ maxPoints: event.target.valueAsNumber })}
              required
            />
            <div className="mt-4">
              <Checkbox
                label={t('acceptLate')}
                checked={input.acceptLate}
                onChange={(event) => change({ acceptLate: event.target.checked })}
              />
            </div>
          </>
        )}
      </Form>
      <Success>{done && t('saved')}</Success>
    </Card>
  );
}
