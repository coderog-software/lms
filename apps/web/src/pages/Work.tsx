import {
  type AnswerValue,
  hasPassed,
  type PaperQuestion,
  type Saved,
  type Submission,
} from '@coderog/contracts';
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, useParams } from 'react-router';
import { api, ApiError } from '../api';
import { AnswerInput } from '../components/AnswerInput';
import { MathText } from '../components/MathText';
import { AnswerResult, PaperAnswer } from '../components/PaperAnswer';
import { QuestionPicture } from '../components/QuestionPicture';
import { RichText } from '../components/RichText';
import { Button, buttonStyle, ErrorMessage, LoadState, Page } from '../components/ui';
import {
  AnswerSaver,
  Bookmarks,
  countdown,
  isAnswered,
  type SaveState,
  ServerClock,
} from '../exam';
import { useAction, useLoad, usePercentage, usePoints } from '../hooks';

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
  const percentage = usePercentage();
  return (
    <>
      <p role="status" className="mt-4 text-lg font-semibold">
        {work.points === null
          ? t(work.questions.length > 0 ? 'handedInToMark' : 'handedIn')
          : points(work.points, work.maxPoints)}
      </p>
      {work.points !== null && work.passPercent !== null && (
        <p className="mt-1">
          <strong>
            {t(hasPassed(work.points, work.maxPoints, work.passPercent) ? 'passed' : 'notPassed')}
          </strong>{' '}
          {t('passMark', { percent: percentage(work.passPercent) })}
        </p>
      )}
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
          <Fragment key={question.id}>
            {startsSection(work.questions, index) && (
              <li className="pt-5">
                <SectionStart work={work} id={question.sectionId} />
              </li>
            )}
            <PaperAnswer question={question} number={index + 1} />
          </Fragment>
        ))}
      </ol>
    </>
  );
}

const startsSection = (questions: PaperQuestion[], index: number) =>
  questions[index]!.sectionId !== null &&
  questions[index]!.sectionId !== questions[index - 1]?.sectionId;

/** The name of a part of the quiz, and the text that its questions are about. */
function SectionStart({ work, id }: { work: Submission; id: string | null }) {
  const section = work.sections.find((one) => one.id === id);
  if (!section) return null;
  return (
    <>
      <h2 className="text-lg font-semibold break-words">
        <bdi>{section.title}</bdi>
      </h2>
      {section.body && (
        <div className="mt-2">
          <RichText text={section.body} />
        </div>
      )}
    </>
  );
}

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
  const [bookmarks] = useState(() => new Bookmarks(work.id));
  const [marks, setMarks] = useState(() => bookmarks.read());
  useEffect(() => bookmarks.write(marks), [bookmarks, marks]);
  /** Practice: questions that were checked, with their result. */
  const [checked, setChecked] = useState<Record<string, PaperQuestion>>(() =>
    Object.fromEntries(work.questions.filter((one) => one.checked).map((one) => [one.id, one])),
  );
  /** The question that is open, when there is one at a time. */
  const [at, setAt] = useState(0);

  useEffect(() => {
    const nudge = () => saver.nudge();
    // On a phone, a page in the background can end without a warning.
    const hide = () => {
      const hidden = document.visibilityState === 'hidden';
      if (work.watch) {
        if (hidden) saver.leave();
        else saver.back();
      }
      if (hidden) saver.nudge();
    };
    const copied = () => saver.note('copied');
    const pasted = () => saver.note('pasted');
    saver.resume();
    if (work.watch) {
      document.addEventListener('copy', copied);
      document.addEventListener('paste', pasted);
    }
    window.addEventListener('online', nudge);
    document.addEventListener('visibilitychange', hide);
    return () => {
      window.removeEventListener('online', nudge);
      document.removeEventListener('visibilitychange', hide);
      document.removeEventListener('copy', copied);
      document.removeEventListener('paste', pasted);
      saver.nudge();
    };
  }, [saver, work.watch]);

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
    bookmarks.write(null);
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
  const { questions, oneAtATime } = work;
  const shown = useRef<HTMLDivElement>(null);
  const [jump, setJump] = useState(0);
  // After a move, the keyboard and the screen reader go on at the question.
  useEffect(() => {
    if (jump > 0) shown.current?.querySelector<HTMLElement>('[data-open]')?.focus();
  }, [jump]);
  const open = (index: number) => {
    setAt(index);
    setJump((before) => before + 1);
  };
  const openId = questions[at]?.id;
  useEffect(() => {
    if (!oneAtATime || !openId) return;
    setMarks((before) =>
      before.seen.includes(openId) ? before : { ...before, seen: [...before.seen, openId] },
    );
  }, [oneAtATime, openId]);
  const stateOf = ({ id }: PaperQuestion): QuestionState =>
    isAnswered(answers[id])
      ? 'answered'
      : !oneAtATime || marks.seen.includes(id)
        ? 'notAnswered'
        : 'notSeen';
  return (
    <>
      <div className="sticky top-0 z-10 -mx-4 mt-3 flex flex-wrap items-center justify-between gap-x-6 gap-y-1 border-y border-slate-300 bg-white px-4 py-2">
        {endsAt && <Timer endsAt={endsAt} clock={clock} onTimeUp={onTimeUp} />}
        <span>{t('answeredCount', { done: count, total: work.questions.length })}</span>
        <span role="status" className={state === 'offline' ? 'font-medium text-red-800' : ''}>
          {t(`saveState.${state}`)}
        </span>
      </div>
      {questions.length > 1 && (
        <Palette
          states={questions.map(stateOf)}
          again={questions.map(({ id }) => marks.again.includes(id))}
          current={oneAtATime ? at : null}
          onOpen={open}
        />
      )}
      <form
        className="max-w-2xl"
        onSubmit={(event) => {
          event.preventDefault();
          setAsking(true);
        }}
      >
        <div ref={shown}>
          {questions.map((question, index) => {
            if (oneAtATime && index !== at) return null;
            const { id } = question;
            return (
              <Fragment key={id}>
                {(oneAtATime || startsSection(questions, index)) && question.sectionId && (
                  <div className="mt-8">
                    <SectionStart work={work} id={question.sectionId} />
                  </div>
                )}
                <Question
                  question={question}
                  number={index + 1}
                  value={answers[id] ?? null}
                  disabled={over || handIn.busy}
                  isOpen={index === at}
                  again={marks.again.includes(id)}
                  onAgain={(again) =>
                    setMarks((before) => ({
                      ...before,
                      again: again
                        ? [...before.again, id]
                        : before.again.filter((other) => other !== id),
                    }))
                  }
                  onChange={(value) => {
                    setAnswers((before) => ({ ...before, [id]: value }));
                    saver.set(id, value);
                  }}
                  {...(checked[id] && { checked: checked[id] })}
                  {...(work.mode === 'practice' && {
                    onCheck: async () => {
                      const value = answers[id] ?? null;
                      const result = await api<PaperQuestion>(
                        'POST',
                        `${path}/questions/${id}/check`,
                        { value },
                      );
                      saver.drop(id);
                      setAnswers((before) => ({ ...before, [id]: result.answer }));
                      setChecked((before) => ({ ...before, [id]: result }));
                    },
                  })}
                />
              </Fragment>
            );
          })}
        </div>
        {oneAtATime && !over && (
          <div className="mt-4 flex flex-wrap justify-between gap-3">
            <Button disabled={at === 0} onClick={() => open(at - 1)}>
              {t('previousQuestion')}
            </Button>
            <Button kind="main" disabled={at === questions.length - 1} onClick={() => open(at + 1)}>
              {t('nextQuestion')}
            </Button>
          </div>
        )}
        {over ? (
          <p role="alert" className="mt-6 font-medium">
            {t('timeUp')}
          </p>
        ) : asking ? (
          <div role="group" aria-label={t('handIn')} className="mt-6">
            <p>
              {count < work.questions.length &&
                `${t('notAnsweredCount', { number: work.questions.length - count })} `}
              {marks.again.length > 0 && `${t('againCount', { number: marks.again.length })} `}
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
            <Button
              type="submit"
              kind={oneAtATime && at < questions.length - 1 ? 'plain' : 'main'}
              disabled={handIn.busy}
            >
              {t('handIn')}
            </Button>
          </div>
        )}
        <ErrorMessage error={handIn.error} />
      </form>
    </>
  );
}

type QuestionState = 'answered' | 'notAnswered' | 'notSeen';
const STATE_STYLE: Record<QuestionState, string> = {
  answered: 'border-green-800 bg-green-800 text-white',
  notAnswered: 'border-slate-500 bg-white text-slate-900',
  notSeen: 'border-dashed border-slate-500 bg-slate-100 text-slate-900',
};

/** All questions at a glance, as in large national exams. */
function Palette({
  states,
  again,
  current,
  onOpen,
}: {
  states: QuestionState[];
  again: boolean[];
  current: number | null;
  onOpen: (index: number) => void;
}) {
  const { t } = useTranslation();
  const used = (['answered', 'notAnswered', 'notSeen'] as const).filter((state) =>
    states.includes(state),
  );
  return (
    <details className="mt-4 max-w-2xl" open={states.length <= 30}>
      <summary className="min-h-11 cursor-pointer py-2 font-medium">{t('allQuestions')}</summary>
      <ul className="flex flex-wrap gap-2">
        {states.map((state, index) => (
          <li key={index}>
            <button
              type="button"
              aria-current={index === current ? 'step' : undefined}
              aria-label={[
                `${t('question')} ${index + 1}`,
                t(`questionState.${state}`),
                again[index] && t('questionState.again'),
              ]
                .filter(Boolean)
                .join(', ')}
              onClick={() => onOpen(index)}
              className={`relative size-11 rounded border tabular-nums aria-[current=step]:outline-2 aria-[current=step]:outline-offset-2 aria-[current=step]:outline-slate-900 ${STATE_STYLE[state]}`}
            >
              {index + 1}
              {again[index] && <Flag className="absolute -end-1.5 -top-1.5" />}
            </button>
          </li>
        ))}
      </ul>
      <ul aria-hidden="true" className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm">
        {used.map((state) => (
          <li key={state} className="flex items-center gap-2">
            <span className={`size-4 rounded border ${STATE_STYLE[state]}`} />
            {t(`questionState.${state}`)}
          </li>
        ))}
        {again.includes(true) && (
          <li className="flex items-center gap-2">
            <Flag /> {t('questionState.again')}
          </li>
        )}
      </ul>
    </details>
  );
}

const Flag = ({ className = '' }: { className?: string }) => (
  <span
    className={`flex size-5 items-center justify-center rounded-full border-2 border-white bg-purple-800 text-xs text-white ${className}`}
  >
    ⚑
  </span>
);

function Question({
  question,
  number,
  value,
  disabled,
  isOpen,
  again,
  onAgain,
  onChange,
  checked,
  onCheck,
}: {
  question: PaperQuestion;
  number: number;
  value: AnswerValue;
  disabled: boolean;
  isOpen: boolean;
  again: boolean;
  onAgain: (again: boolean) => void;
  onChange: (value: AnswerValue) => void;
  checked?: PaperQuestion;
  onCheck?: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const points = usePoints();
  const check = useAction(async () => onCheck?.());
  const { kind } = question;
  const box = 'mt-6 min-w-0 rounded-lg border border-slate-200 bg-white p-5';
  // Focus comes here when someone moves to this question.
  const target = { tabIndex: -1, ...(isOpen && { 'data-open': true }) };
  if (checked) {
    return (
      <section {...target} aria-label={`${t('question')} ${number}`} className={box}>
        <AnswerResult question={checked} number={number} />
      </section>
    );
  }
  return (
    <fieldset {...target} disabled={disabled || check.busy} className={`${box} pt-0`}>
      <legend className="float-start w-full pt-5">
        <span dir="auto" className="block font-medium break-words whitespace-pre-line">
          {number}. {kind === 'blanks' ? t('fillGaps') : <MathText text={question.text} />}
        </span>
        <span className="text-sm text-slate-600">
          {points(question.points)}
          {question.penalty > 0 && ` · ${t('wrongAnswerCosts', { points: question.penalty })}`}
          {kind === 'multiple' && ` · ${t('chooseAll')}`}
        </span>
      </legend>
      <div className="clear-both pt-2">
        <QuestionPicture picture={question.picture} />
        <AnswerInput question={question} value={value} onChange={onChange} />
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {onCheck && kind !== 'essay' && (
            <Button
              disabled={disabled || check.busy || !isAnswered(value)}
              onClick={() => void check.run()}
            >
              {t('checkAnswer')}
              <span className="sr-only">: {number}</span>
            </Button>
          )}
          <button
            type="button"
            aria-pressed={again}
            onClick={() => onAgain(!again)}
            className="min-h-11 rounded border border-slate-500 bg-white px-3 text-sm hover:bg-slate-100 aria-pressed:border-purple-800 aria-pressed:bg-purple-800 aria-pressed:text-white"
          >
            <span aria-hidden="true">⚑</span> {t('lookAgain')}
            <span className="sr-only">: {number}</span>
          </button>
          {isAnswered(value) && ['single', 'true_false', 'ordering'].includes(kind) && (
            <button
              type="button"
              onClick={() => onChange(null)}
              className="min-h-11 px-3 text-sm underline"
            >
              {t('clearAnswer')}
              <span className="sr-only">: {number}</span>
            </button>
          )}
        </div>
        <ErrorMessage error={check.error} />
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
