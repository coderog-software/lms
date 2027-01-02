import type { Marks, PaperQuestion, Review } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { api } from '../api';
import { FileList } from '../components/FileList';
import { MoreTime } from '../components/MoreTime';
import { PaperAnswer } from '../components/PaperAnswer';
import {
  buttonStyle,
  Card,
  Field,
  Form,
  LoadState,
  Page,
  Success,
  TextArea,
} from '../components/ui';
import { useAction, useDateTime, useLoad, usePoints } from '../hooks';

/** The work of one student, for the person who marks it. */
export default function Marking() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const dateTime = useDateTime();
  const points = usePoints();
  const { id = '' } = useParams();
  const { data: work, error, reload, setData } = useLoad<Review>(`/submissions/${id}`);
  if (!work) {
    return (
      <Page key="loading" title={t('results')}>
        <LoadState error={error} reload={reload} />
      </Page>
    );
  }
  const results = `/assessments/${work.assessmentId}/results`;
  return (
    <Page key={work.id} title={work.student.displayName}>
      <p className="mt-1 flex flex-wrap gap-x-4 text-slate-600">
        <bdi>{work.title}</bdi>
        {work.kind === 'quiz' && <span>{t('attempt', { number: work.number })}</span>}
        {work.submittedAt && <span>{t('handedInAt', { time: dateTime(work.submittedAt) })}</span>}
        {work.late && <strong>{t('late')}</strong>}
      </p>
      <p className="mt-3 text-lg font-semibold">
        {work.points === null ? t('toMark') : points(work.points, work.maxPoints)}
      </p>
      <div className="mt-3 flex max-w-2xl flex-wrap gap-3">
        <Link to={results} className={buttonStyle('plain')}>
          {t('allResults')}
        </Link>
        <MoreTime
          submissionId={work.id}
          name={work.student.displayName}
          days={work.kind === 'assignment'}
          handedIn
          onDone={() => void navigate(results)}
        />
      </div>
      {work.kind === 'assignment' && (work.body || work.files.length > 0) && (
        <Card title={t('content')}>
          {work.body && (
            <p dir="auto" className="break-words whitespace-pre-wrap">
              {work.body}
            </p>
          )}
          <FileList files={work.files} />
        </Card>
      )}
      {work.watch && <Events events={work.events} />}
      <MarkForm work={work} onChange={setData} />
    </Page>
  );
}

/** What happened during the attempt. A sign to ask about, never a proof. */
function Events({ events }: Pick<Review, 'events'>) {
  const { t, i18n } = useTranslation();
  const dateTime = useDateTime();
  const length = new Intl.NumberFormat(i18n.language, {
    style: 'unit',
    unit: 'second',
    unitDisplay: 'long',
  });
  return (
    <Card title={t('watched')}>
      <p>{t(events.length === 0 ? 'watchedNothing' : 'watchedHint')}</p>
      {events.length > 0 && (
        <ul className="mt-2 max-h-60 overflow-y-auto" tabIndex={0}>
          {events.map(({ kind, at, seconds }, index) => (
            <li key={index} className="py-1">
              <span className="text-slate-600">{dateTime(new Date(at).toISOString())}</span>{' '}
              {t(`watch.${kind}`)}
              {seconds > 0 && ` (${length.format(seconds)})`}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

type Mark = { points: string; feedback: string };

function MarkForm({ work, onChange }: { work: Review; onChange: (work: Review) => void }) {
  const { t } = useTranslation();
  const quiz = work.kind === 'quiz';
  const [total, setTotal] = useState(work.points?.toString() ?? '');
  const [feedback, setFeedback] = useState(work.feedback);
  // Only what was changed here is sent, so the system can go on marking the rest.
  const [marks, setMarks] = useState<Record<string, Mark>>({});
  const [done, setDone] = useState(false);
  const { run, ...state } = useAction(async () => {
    setDone(false);
    const input: Marks = {
      answers: Object.entries(marks).map(([questionId, mark]) => ({
        questionId,
        points: mark.points === '' ? null : Number(mark.points),
        feedback: mark.feedback,
      })),
      feedback,
      ...(!quiz && total !== '' && { points: Number(total) }),
    };
    onChange(await api<Review>('PUT', `/submissions/${work.id}/marks`, input));
    setMarks({});
    setDone(true);
  });
  const markOf = ({ id, result }: PaperQuestion): Mark =>
    marks[id] ?? { points: result?.points?.toString() ?? '', feedback: result?.feedback ?? '' };
  const mark = (question: PaperQuestion, part: Partial<Mark>) => {
    setDone(false);
    setMarks({ ...marks, [question.id]: { ...markOf(question), ...part } });
  };
  return (
    <Card title={t('marking')}>
      <Form onSubmit={() => void run()} submit={t('saveMarks')} {...state}>
        {quiz ? (
          <ol className="divide-y divide-slate-200">
            {work.questions.map((question, index) => (
              <PaperAnswer key={question.id} question={question} number={index + 1}>
                <div className="grid gap-x-4 sm:grid-cols-[8rem_1fr]">
                  <Field
                    label={t('points')}
                    type="number"
                    min={-question.points}
                    max={question.points}
                    step={0.01}
                    aria-label={t('pointsForQuestion', { number: index + 1 })}
                    value={markOf(question).points}
                    onChange={(event) => mark(question, { points: event.target.value })}
                  />
                  <TextArea
                    label={t('feedback')}
                    rows={1}
                    maxLength={5000}
                    aria-label={t('feedbackForQuestion', { number: index + 1 })}
                    value={markOf(question).feedback}
                    onChange={(event) => mark(question, { feedback: event.target.value })}
                  />
                </div>
              </PaperAnswer>
            ))}
          </ol>
        ) : (
          <Field
            label={t('pointsUpTo', { max: work.maxPoints })}
            hint={t('pointsHint')}
            type="number"
            min={0}
            max={work.maxPoints}
            step={0.25}
            value={total}
            onChange={(event) => setTotal(event.target.value)}
          />
        )}
        <TextArea
          label={t('feedbackForStudent')}
          rows={4}
          maxLength={5000}
          value={feedback}
          onChange={(event) => setFeedback(event.target.value)}
        />
      </Form>
      <Success>{done && t('saved')}</Success>
    </Card>
  );
}
