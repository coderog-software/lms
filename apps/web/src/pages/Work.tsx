import type { AnswerValue, PaperQuestion, Saved, Submission } from '@coderog/contracts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, useParams } from 'react-router';
import { api, ApiError } from '../api';
import { PaperAnswer } from '../components/PaperAnswer';
import { Button, buttonStyle, Checkbox, ErrorMessage, LoadState, Page } from '../components/ui';
import { AnswerSaver, countdown, type SaveState, ServerClock } from '../exam';
import { useAction, useLoad, usePoints } from '../hooks';

/** One attempt at a quiz: the paper while it runs, and the result afterwards. */
export default function Work() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const { data: work, error, reload, setData } = useLoad<Submission>(`/learning/submissions/${id}`);
  const [tooLate, setTooLate] = useState(false);
  if (!work) {
    return (
      <Page key="loading" title={t('tasks')}>
        <LoadState error={error} reload={reload} />
      </Page>
    );
  }
  if (work.kind === 'assignment') return <Navigate to={`/tasks/${work.assessmentId}`} replace />;
  const active = work.status === 'active';
  return (
    <Page key={active ? 'paper' : 'result'} title={work.title}>
      {active ? (
        <Paper
          work={work}
          onEnd={(done, lost) => {
            setTooLate(lost);
            setData(done);
          }}
        />
      ) : (
        <Result work={work} tooLate={tooLate} />
      )}
    </Page>
  );
}

function Result({ work, tooLate }: { work: Submission; tooLate: boolean }) {
  const { t } = useTranslation();
  const points = usePoints();
  return (
    <>
      <p role="status" className="mt-4 text-lg font-semibold">
        {work.points === null
          ? t(work.questions.length > 0 ? 'handedInToMark' : 'handedIn')
          : points(work.points, work.maxPoints)}
      </p>
      {tooLate && (
        <p className="mt-4 max-w-2xl rounded border border-red-300 bg-red-50 p-3 text-red-900">
          {t('answersTooLate')}
        </p>
      )}
      {work.feedback && (
        <p className="mt-2 max-w-2xl break-words whitespace-pre-line">
          <strong>{t('feedback')}:</strong> <bdi>{work.feedback}</bdi>
        </p>
      )}
      <Link to={`/tasks/${work.assessmentId}`} className={`mt-4 ${buttonStyle('plain')}`}>
        {t('backToCourse', { name: work.title })}
      </Link>
      <ol className="mt-4 max-w-2xl divide-y divide-slate-200">
        {work.questions.map((question, index) => (
          <PaperAnswer key={question.id} question={question} number={index + 1} />
        ))}
      </ol>
    </>
  );
}

const isAnswered = (value: AnswerValue | undefined) =>
  value !== undefined &&
  value !== null &&
  (typeof value === 'string' ? value.trim() !== '' : !Array.isArray(value) || value.length > 0);

function Paper({
  work,
  onEnd,
}: {
  work: Submission;
  /** `lost`: some answers arrived too late. */
  onEnd: (work: Submission, lost: boolean) => void;
}) {
  const { t } = useTranslation();
  const path = `/learning/submissions/${work.id}`;
  const [state, setState] = useState<SaveState>('saved');
  const [endsAt, setEndsAt] = useState(work.endsAt);
  const [clock] = useState(() => new ServerClock(work.serverTime));
  const [saver] = useState(
    () =>
      new AnswerSaver({
        id: work.id,
        send: (body) => api<Saved>('PUT', path, body),
        onState: setState,
        onSaved: (saved) => {
          clock.set(saved.serverTime);
          setEndsAt(saved.endsAt);
        },
        now: clock.now,
      }),
  );
  const [answers, setAnswers] = useState<Record<string, AnswerValue>>(() => ({
    ...Object.fromEntries(work.questions.map(({ id, answer }) => [id, answer])),
    // Answers from this device that did not arrive before the page was closed.
    ...Object.fromEntries([...saver.unsaved].map(([id, { value }]) => [id, value])),
  }));
  const [timeUp, setTimeUp] = useState(false);
  const [asking, setAsking] = useState(false);

  useEffect(() => {
    const nudge = () => saver.nudge();
    // On a phone, a page in the background can end without a warning.
    const hide = () => document.visibilityState === 'hidden' && saver.nudge();
    saver.resume();
    window.addEventListener('online', nudge);
    document.addEventListener('visibilitychange', hide);
    return () => {
      window.removeEventListener('online', nudge);
      document.removeEventListener('visibilitychange', hide);
      saver.nudge();
    };
  }, [saver]);

  const handIn = useAction(async () => {
    setAsking(false);
    let lost = false;
    try {
      await saver.flush();
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      if (!['time_over', 'handed_in_already'].includes(error.code)) throw error;
      lost = true;
    }
    const done = await api<Submission>('POST', `${path}/hand-in`);
    saver.stop();
    onEnd(done, lost);
  });

  // When time is up it is handed in by itself, and tried again until there is a connection.
  const finish = useRef(handIn.run);
  useEffect(() => {
    finish.current = handIn.run;
  });
  const over = timeUp || state === 'too_late';
  useEffect(() => {
    if (!over) return;
    // Not everyone in the same second. The server still accepts answers for half a minute.
    let timer = setTimeout(function attempt() {
      void finish.current();
      timer = setTimeout(attempt, 5000 + Math.random() * 5000);
    }, Math.random() * 5000);
    return () => clearTimeout(timer);
  }, [over]);

  const onTimeUp = useCallback((up: boolean) => setTimeUp(up), []);
  const count = work.questions.filter(({ id }) => isAnswered(answers[id])).length;
  return (
    <>
      <div className="sticky top-0 z-10 -mx-4 mt-3 flex flex-wrap items-center justify-between gap-x-6 gap-y-1 border-y border-slate-300 bg-white px-4 py-2">
        {endsAt && <Timer endsAt={endsAt} clock={clock} onTimeUp={onTimeUp} />}
        <span>{t('answeredCount', { done: count, total: work.questions.length })}</span>
        <span role="status" className={state === 'offline' ? 'font-medium text-red-800' : ''}>
          {t(`saveState.${state}`)}
        </span>
      </div>
      <form
        className="max-w-2xl"
        onSubmit={(event) => {
          event.preventDefault();
          setAsking(true);
        }}
      >
        {work.questions.map((question, index) => (
          <Question
            key={question.id}
            question={question}
            number={index + 1}
            value={answers[question.id] ?? null}
            disabled={over || handIn.busy}
            onChange={(value) => {
              setAnswers((before) => ({ ...before, [question.id]: value }));
              saver.set(question.id, value);
            }}
          />
        ))}
        {over ? (
          <p role="alert" className="mt-6 font-medium">
            {t('timeUp')}
          </p>
        ) : asking ? (
          <div role="group" aria-label={t('handIn')} className="mt-6">
            <p>
              {count < work.questions.length &&
                `${t('notAnsweredCount', { number: work.questions.length - count })} `}
              {t('confirm.question')}
            </p>
            <div className="mt-3 flex flex-wrap gap-3">
              <Button kind="main" autoFocus onClick={() => void handIn.run()}>
                {t('handIn')}
              </Button>
              <Button onClick={() => setAsking(false)}>{t('cancel')}</Button>
            </div>
          </div>
        ) : (
          <div className="mt-6">
            <Button type="submit" kind="main" disabled={handIn.busy}>
              {t('handIn')}
            </Button>
          </div>
        )}
        <ErrorMessage error={handIn.error} />
      </form>
    </>
  );
}

function Question({
  question,
  number,
  value,
  disabled,
  onChange,
}: {
  question: PaperQuestion;
  number: number;
  value: AnswerValue;
  disabled: boolean;
  onChange: (value: AnswerValue) => void;
}) {
  const { t } = useTranslation();
  const points = usePoints();
  const { id, kind, options } = question;
  const legend = `${number}. ${question.text}`;
  const choices = useMemo(
    () =>
      kind === 'true_false'
        ? [
            { id: 'true', text: t('true') },
            { id: 'false', text: t('false') },
          ]
        : options,
    [kind, options, t],
  );
  const chosen = Array.isArray(value) ? value : value === null ? [] : [String(value)];
  return (
    <fieldset
      disabled={disabled}
      className="mt-6 min-w-0 rounded-lg border border-slate-200 bg-white p-5 pt-0"
    >
      <legend className="float-start w-full pt-5">
        <span dir="auto" className="block font-medium break-words whitespace-pre-line">
          {legend}
        </span>
        <span className="text-sm text-slate-600">
          {points(question.points)}
          {kind === 'multiple' && ` · ${t('chooseAll')}`}
        </span>
      </legend>
      <div className="clear-both pt-2">
        {kind === 'short' && (
          <input
            dir="auto"
            autoComplete="off"
            aria-label={t('yourAnswer')}
            className="block min-h-11 w-full rounded border border-slate-500 bg-white px-3"
            value={typeof value === 'string' ? value : ''}
            maxLength={500}
            // Enter must not hand in the whole exam.
            onKeyDown={(event) => event.key === 'Enter' && event.preventDefault()}
            onChange={(event) => onChange(event.target.value)}
          />
        )}
        {kind === 'essay' && (
          <textarea
            dir="auto"
            aria-label={t('yourAnswer')}
            className="block w-full rounded border border-slate-500 bg-white px-3 py-2"
            rows={8}
            value={typeof value === 'string' ? value : ''}
            maxLength={20_000}
            onChange={(event) => onChange(event.target.value)}
          />
        )}
        {kind === 'multiple' &&
          choices.map((option) => (
            <Checkbox
              key={option.id}
              label={<bdi>{option.text}</bdi>}
              checked={chosen.includes(option.id)}
              onChange={({ target }) =>
                onChange(
                  target.checked
                    ? [...chosen, option.id]
                    : chosen.filter((other) => other !== option.id),
                )
              }
            />
          ))}
        {(kind === 'single' || kind === 'true_false') &&
          choices.map((option) => (
            <label key={option.id} className="flex min-h-11 items-center gap-3">
              <input
                type="radio"
                name={id}
                className="size-5 shrink-0 accent-(--brand)"
                checked={chosen.includes(option.id)}
                onChange={() => onChange(kind === 'single' ? option.id : option.id === 'true')}
              />
              <bdi>{option.text}</bdi>
            </label>
          ))}
      </div>
    </fieldset>
  );
}

/** Minutes at which a screen reader says how much time is left. */
const REMINDERS = [30, 10, 5, 1];

function Timer({
  endsAt,
  clock,
  onTimeUp,
}: {
  endsAt: string;
  clock: ServerClock;
  onTimeUp: (up: boolean) => void;
}) {
  const { t } = useTranslation();
  const [left, setLeft] = useState(() => Date.parse(endsAt) - clock.now());
  useEffect(() => {
    const tick = () => {
      const now = Date.parse(endsAt) - clock.now();
      setLeft(now);
      onTimeUp(now <= 0);
    };
    tick();
    const timer = setInterval(tick, 500);
    return () => clearInterval(timer);
  }, [endsAt, clock, onTimeUp]);
  const reminder = REMINDERS.filter((minutes) => left <= minutes * 60_000).at(-1);
  return (
    <span className={left < 60_000 ? 'font-bold text-red-800' : 'font-semibold'}>
      {t('timeLeft')}:{' '}
      <span role="timer" className="tabular-nums">
        {countdown(left)}
      </span>
      <span role="status" className="sr-only">
        {reminder && left > 0 && t('minutesLeft', { number: reminder })}
      </span>
    </span>
  );
}
