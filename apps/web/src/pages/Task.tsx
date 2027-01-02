import type { FileInfo, Submission, TaskDetail } from '@coderog/contracts';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { api } from '../api';
import { FileEditor } from '../components/FileEditor';
import { FileList } from '../components/FileList';
import { RichText } from '../components/RichText';
import { TaskDates } from '../components/Tasks';
import {
  Button,
  Card,
  ConfirmButton,
  Details,
  ErrorMessage,
  Field,
  LoadState,
  Page,
  TextArea,
} from '../components/ui';
import { countdown, ServerClock } from '../exam';
import { useAction, useDateTime, useLoad, usePercentage, usePoints } from '../hooks';

/** One assignment or quiz, for a student. */
export default function TaskPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const { data: task, error, reload } = useLoad<TaskDetail>(`/learning/assessments/${id}`);
  if (!task) {
    return (
      <Page key="loading" title={t('tasks')}>
        <LoadState error={error} reload={reload} />
      </Page>
    );
  }
  return (
    <Page key={task.id} title={task.title}>
      <p className="mt-1 flex flex-wrap gap-x-4 text-slate-600">
        <span>{t(`assessmentKind.${task.kind}`)}</span>
        <Link to={`/learn/${task.courseId}`} className="underline">
          <bdi>{task.courseTitle}</bdi>
        </Link>
        {task.className && <bdi>{task.className}</bdi>}
        <TaskDates task={task} />
      </p>
      {task.body && (
        <div className="mt-6 max-w-2xl">
          <RichText text={task.body} />
        </div>
      )}
      {task.files.length > 0 && (
        <Card title={t('files')}>
          <FileList files={task.files} />
        </Card>
      )}
      {task.kind === 'quiz' ? (
        <Quiz task={task} reload={reload} />
      ) : (
        <Assignment task={task} reload={reload} />
      )}
    </Page>
  );
}

interface Props {
  task: TaskDetail;
  reload: () => void;
}

function Quiz({ task, reload }: Props) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const dateTime = useDateTime();
  const points = usePoints();
  const percentage = usePercentage();
  const [code, setCode] = useState('');
  const active = task.attempts.find(({ status }) => status === 'active');
  const start = useAction(async () => {
    const work = await api<Submission>('POST', `/learning/assessments/${task.id}/submissions`, {
      accessCode: code,
    });
    await navigate(`/work/${work.id}`);
  });
  const left = task.maxAttempts - task.attempts.length;
  return (
    <>
      <Card title={t('about')}>
        <Details
          items={[
            [t('questions'), task.questionCount],
            [t('points'), points(task.maxPoints)],
            [
              t('timeLimit'),
              task.timeLimitMinutes
                ? t('minutesCount', { number: task.timeLimitMinutes })
                : t('noLimit'),
            ],
            [t('attempts'), task.maxAttempts],
            ...(task.maxAttempts > 1
              ? [[t('attemptCounts'), t(`attemptCounts.${task.gradeFrom}`)] as [string, string]]
              : []),
            ...(task.passPercent !== null
              ? [[t('neededToPass'), percentage(task.passPercent)] as [string, string]]
              : []),
          ]}
        />
        {task.mode === 'practice' && <p className="mt-4">{t('practiceHint')}</p>}
        {task.hasPenalty && <p className="mt-4 font-medium">{t('penaltyWarning')}</p>}
        {task.state === 'upcoming' ? (
          <Waiting task={task} onOpen={reload} />
        ) : task.canStart || active ? (
          <>
            {!active && task.timeLimitMinutes !== null && (
              <p className="mt-4">{t('timeStartsHint')}</p>
            )}
            <p className="mt-2">{t('connectionHint')}</p>
            {task.watch && <p className="mt-2 font-medium">{t('watchWarning')}</p>}
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void start.run();
              }}
            >
              {task.needsCode && !active && (
                <Field
                  label={t('accessCode')}
                  hint={t('accessCodeAsk')}
                  autoComplete="off"
                  autoCapitalize="none"
                  value={code}
                  maxLength={50}
                  required
                  onChange={(event) => setCode(event.target.value)}
                />
              )}
              <div className="mt-4">
                <Button type="submit" kind="main" disabled={start.busy}>
                  {t(
                    active
                      ? 'continueQuiz'
                      : task.attempts.length > 0
                        ? 'tryOnceMore'
                        : 'startQuiz',
                  )}
                </Button>
              </div>
            </form>
          </>
        ) : (
          <p className="mt-4 font-medium">
            {t(left > 0 && task.state === 'missed' ? 'taskClosed' : `taskState.${task.state}`)}
          </p>
        )}
        <ErrorMessage error={start.error} />
      </Card>
      {task.attempts.some(({ status }) => status !== 'active') && (
        <Card title={t('results')}>
          <ul className="divide-y divide-slate-200">
            {task.attempts
              .filter(({ status }) => status !== 'active')
              .map((attempt) => (
                <li
                  key={attempt.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-2"
                >
                  <Link to={`/work/${attempt.id}`} className="py-2 underline">
                    {t('attempt', { number: attempt.number })}
                    {attempt.submittedAt && ` · ${dateTime(attempt.submittedAt)}`}
                  </Link>
                  <span>
                    {attempt.points === null
                      ? t('notMarkedYet')
                      : points(attempt.points, task.maxPoints)}
                  </span>
                </li>
              ))}
          </ul>
          {task.showResults === 'after_due' && task.state !== 'marked' && (
            <p className="mt-3">{t('resultsAfterDue')}</p>
          )}
        </Card>
      )}
    </>
  );
}

/** Counts down to the opening. In a very large group, everyone gets a slightly different moment. */
function Waiting({ task, onOpen }: { task: TaskDetail; onOpen: () => void }) {
  const { t } = useTranslation();
  const [clock] = useState(() => new ServerClock(task.serverTime));
  const [opens] = useState(
    () => Date.parse(task.opensAt!) + Math.random() * task.startSpreadSeconds * 1000,
  );
  const [left, setLeft] = useState(() => opens - clock.now());
  useEffect(() => {
    const timer = setInterval(() => {
      const now = opens - clock.now();
      setLeft(now);
      if (now > 0) return;
      clearInterval(timer);
      onOpen();
    }, 1000);
    return () => clearInterval(timer);
  }, [clock, opens, onOpen]);
  return (
    <p className="mt-4 font-medium">
      {t('taskState.upcoming')}{' '}
      {left < 86_400_000 && (
        <span role="timer" className="tabular-nums">
          {countdown(left)}
        </span>
      )}
    </p>
  );
}

function Assignment({ task, reload }: Props) {
  const { t } = useTranslation();
  const [mine] = task.attempts;
  const start = useAction(async () => {
    await api<Submission>('POST', `/learning/assessments/${task.id}/submissions`, {});
    reload();
  });
  if (mine) return <MyWork key={mine.id} id={mine.id} closed={task.state === 'missed'} />;
  return (
    <Card title={t('yourWork')}>
      {task.canStart ? (
        <Button kind="main" disabled={start.busy} onClick={() => void start.run()}>
          {t('startAssignment')}
        </Button>
      ) : task.state === 'upcoming' ? (
        <Waiting task={task} onOpen={reload} />
      ) : (
        <p>{t('taskClosed')}</p>
      )}
      <ErrorMessage error={start.error} />
    </Card>
  );
}

function MyWork({ id, closed }: { id: string; closed: boolean }) {
  const { t } = useTranslation();
  const dateTime = useDateTime();
  const points = usePoints();
  const path = `/learning/submissions/${id}`;
  const { data: work, error, reload, setData } = useLoad<Submission>(path);
  const back = useAction(async () => setData(await api<Submission>('DELETE', `${path}/hand-in`)));
  if (!work) return <LoadState error={error} reload={reload} />;
  if (work.status === 'active' && !closed) {
    return <Draft key={work.startedAt} work={work} onChange={setData} />;
  }
  return (
    <Card title={t('yourWork')}>
      <p role="status" className="font-medium">
        {work.submittedAt
          ? t('handedInAt', { time: dateTime(work.submittedAt) })
          : t('neverHandedIn')}
        {work.late && ` (${t('late')})`}
      </p>
      {work.points !== null && (
        <p className="mt-2 text-lg font-semibold">{points(work.points, work.maxPoints)}</p>
      )}
      {work.feedback && (
        <p className="mt-2 break-words whitespace-pre-line">
          <strong>{t('feedback')}:</strong> <bdi>{work.feedback}</bdi>
        </p>
      )}
      {work.body && (
        <p
          dir="auto"
          className="mt-4 rounded border border-slate-200 p-3 break-words whitespace-pre-wrap"
        >
          {work.body}
        </p>
      )}
      <FileList files={work.files} />
      {work.status === 'submitted' && (
        <div className="mt-4">
          <Button disabled={back.busy} onClick={() => void back.run()}>
            {t('takeBack')}
          </Button>
        </div>
      )}
      <ErrorMessage error={back.error} />
    </Card>
  );
}

function Draft({ work, onChange }: { work: Submission; onChange: (work: Submission) => void }) {
  const { t } = useTranslation();
  const dateTime = useDateTime();
  const path = `/learning/submissions/${work.id}`;
  const [body, setBody] = useState(work.body);
  const [saved, setSaved] = useState(work.body);
  const save = useAction(async () => {
    await api('PUT', path, { body });
    setSaved(body);
  });
  const handIn = useAction(async () => {
    if (body !== saved) await api('PUT', path, { body });
    onChange(await api<Submission>('POST', `${path}/hand-in`));
  });
  return (
    <Card title={t('yourWork')}>
      {work.endsAt && <p>{t('dueAt', { time: dateTime(work.endsAt) })}</p>}
      <TextArea
        label={t('lessonText')}
        rows={10}
        maxLength={50_000}
        value={body}
        onChange={(event) => setBody(event.target.value)}
      />
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button disabled={save.busy || body === saved} onClick={() => void save.run()}>
          {t('saveDraft')}
        </Button>
        <span role="status">{body !== '' && body === saved && t('saved')}</span>
      </div>
      <ErrorMessage error={save.error} />
      <h3 className="mt-6 font-semibold">{t('files')}</h3>
      <FileEditor
        owner={path}
        files={work.files}
        onChange={(files: FileInfo[]) => onChange({ ...work, files })}
      />
      <hr className="my-5 border-slate-200" />
      <p className="mb-3">{t('handInHint')}</p>
      <ConfirmButton label={t('handIn')} busy={handIn.busy} onConfirm={() => void handIn.run()} />
      <ErrorMessage error={handIn.error} />
    </Card>
  );
}
