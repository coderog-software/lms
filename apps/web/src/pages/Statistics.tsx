import {
  type AssessmentDetail,
  MIN_ATTEMPTS_FOR_STATISTICS,
  type QuizStatistics,
} from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { GAPS_ALL } from '../components/AnswerInput';
import { MathText } from '../components/MathText';
import { buttonStyle, Card, Details, LoadState, Page } from '../components/ui';
import { useLoad, usePercentage } from '../hooks';

type Item = QuizStatistics['questions'][number];

/** How a quiz went, and which of its questions are good. */
export default function Statistics() {
  const { t, i18n } = useTranslation();
  const percentage = usePercentage();
  const { id = '' } = useParams();
  const { data: quiz } = useLoad<AssessmentDetail>(`/assessments/${id}`);
  const { data, error, reload } = useLoad<QuizStatistics>(`/assessments/${id}/statistics`);
  if (!data || !quiz) {
    return (
      <Page key="loading" title={t('statistics')}>
        <LoadState error={error} reload={reload} />
      </Page>
    );
  }
  const number = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 2 });
  return (
    <Page key="ready" title={t('statisticsOf', { name: quiz.title })}>
      <div className="mt-3 flex flex-wrap gap-3">
        <Link to={`/assessments/${id}`} className={buttonStyle('plain')}>
          {t('backToCourse', { name: quiz.title })}
        </Link>
        <Link to={`/assessments/${id}/results`} className={buttonStyle('plain')}>
          {t('results')}
        </Link>
      </div>
      {data.attempts === 0 ? (
        <p className="mt-6">{t('statisticsEmpty')}</p>
      ) : (
        <>
          <Card title={t('overview')}>
            <Details
              items={[
                [t('students'), number.format(data.attempts)],
                [t('averageResult'), percentage(data.average)],
                [t('median'), percentage(data.median)],
                [t('lowestHighest'), `${percentage(data.lowest)} – ${percentage(data.highest)}`],
                ...(data.passed === null
                  ? []
                  : [[t('passed'), percentage(data.passed)] as [string, string]]),
                ...(data.reliability === null
                  ? []
                  : [[t('reliability'), number.format(data.reliability)] as [string, string]]),
              ]}
            />
            <p className="mt-3 text-sm text-slate-600">
              {t('statisticsHint')} {data.reliability !== null && t('reliabilityHint')}
            </p>
          </Card>
          <Spread counts={data.spread} />
          <Card title={t('questions')}>
            {data.attempts < MIN_ATTEMPTS_FOR_STATISTICS && (
              <p>{t('fewAttempts', { number: MIN_ATTEMPTS_FOR_STATISTICS })}</p>
            )}
            <ol className="divide-y divide-slate-200">
              {data.questions.map((question, index) => (
                <QuestionFacts
                  key={question.id}
                  quizId={id}
                  question={question}
                  number={index + 1}
                />
              ))}
            </ol>
          </Card>
        </>
      )}
    </Page>
  );
}

/** Students by their result, in steps of ten percent. */
function Spread({ counts }: { counts: number[] }) {
  const { t, i18n } = useTranslation();
  const [pointed, setPointed] = useState<number | null>(null);
  const number = new Intl.NumberFormat(i18n.language);
  const most = Math.max(1, ...counts);
  const range = (step: number) =>
    `${number.format(step * 10)}–${number.format(step === 9 ? 100 : step * 10 + 9)}%`;
  return (
    <figure className="mt-6 max-w-2xl rounded-lg border border-slate-200 bg-white p-5">
      <figcaption>
        <h2 className="text-lg font-semibold">{t('spread')}</h2>
        <p aria-hidden="true" className="min-h-6 text-sm text-slate-600">
          {pointed !== null &&
            `${range(pointed)}: ${t('studentsCount', { number: counts[pointed]! })}`}
        </p>
      </figcaption>
      {/* The numbers stand on the columns, and this list is what a screen reader gets. */}
      <ul className="sr-only">
        {counts.map((count, step) => (
          <li key={step}>
            {range(step)}: {t('studentsCount', { number: count })}
          </li>
        ))}
      </ul>
      <div aria-hidden="true" dir="ltr" onPointerLeave={() => setPointed(null)}>
        <div className="mt-2 flex h-36 border-b border-slate-400">
          {counts.map((count, step) => (
            <div
              key={step}
              className="flex flex-1 flex-col items-center justify-end"
              onPointerEnter={() => setPointed(step)}
              onPointerDown={() => setPointed(step)}
            >
              {count > 0 && (
                <>
                  <span className="text-xs text-slate-700 tabular-nums">
                    {number.format(count)}
                  </span>
                  <div
                    className={`w-4/5 rounded-t ${pointed === step ? 'bg-[#1a5cab]' : 'bg-[#257de0]'}`}
                    style={{ height: `${(80 * count) / most}%` }}
                  />
                </>
              )}
            </div>
          ))}
        </div>
        <div className="flex justify-between text-xs text-slate-600">
          {[0, 20, 40, 60, 80, 100].map((percent) => (
            <span key={percent} className="w-0">
              {/* In the middle below its line. The first and the last stay inside the box. */}
              <span className="inline-block" style={{ transform: `translateX(-${percent}%)` }}>
                {number.format(percent)}%
              </span>
            </span>
          ))}
        </div>
      </div>
    </figure>
  );
}

/** What the numbers of a question mean, in words. The limits are those that Moodle documents. */
function verdictOf({ cancelled, given, average, discrimination }: Item) {
  // With a few students it would be chance.
  if (cancelled || given < MIN_ATTEMPTS_FOR_STATISTICS) return null;
  if (discrimination !== null && discrimination < 0) return 'negative';
  if (average !== null && average >= 95) return 'veryEasy';
  if (average !== null && average <= 20) return 'veryHard';
  if (discrimination !== null && discrimination < 0.2) return 'weak';
  return discrimination === null ? null : 'good';
}

function QuestionFacts({
  quizId,
  question,
  number,
}: {
  quizId: string;
  question: Item;
  number: number;
}) {
  const { t, i18n } = useTranslation();
  const percentage = usePercentage();
  const { given, blank, average, discrimination, options } = question;
  const verdict = verdictOf(question);
  const isWarning = verdict === 'negative';
  const most = Math.max(1, given);
  const decimal = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 2 });
  return (
    <li className="py-4">
      <p dir="auto" className="font-medium break-words whitespace-pre-line">
        {number}. <MathText text={question.text.replace(GAPS_ALL, '($1)')} />
      </p>
      <p className="mt-1 text-sm text-slate-600">
        {[
          t(`questionKind.${question.kind}`),
          `${t('averageResult')}: ${percentage(average)}`,
          `${t('students')}: ${given}`,
          blank > 0 && `${t('noAnswer')}: ${blank}`,
          discrimination !== null && `${t('discrimination')}: ${decimal.format(discrimination)}`,
        ]
          .filter(Boolean)
          .join(' · ')}
      </p>
      {question.cancelled && <p className="text-sm font-semibold">{t('questionCancelled')}</p>}
      {verdict && (
        <p className={`mt-1 text-sm ${isWarning ? 'font-semibold text-red-900' : ''}`}>
          <span aria-hidden="true">{verdict === 'good' ? '✓' : isWarning ? '⚠' : '•'}</span>{' '}
          {t(`verdict.${verdict}`)}
        </p>
      )}
      {options.length > 0 && given > 0 && (
        <ul className="mt-2">
          {options.map((option, index) => (
            <li key={index} className="mt-1 text-sm">
              <div className="flex justify-between gap-3">
                <span className="min-w-0 break-words">
                  <bdi>
                    <MathText text={option.text} />
                  </bdi>
                  {option.correct && <span className="text-green-900"> ✓ {t('rightAnswer')}</span>}
                </span>
                <span className="tabular-nums">
                  {option.chosen} ({percentage((100 * option.chosen) / most)})
                </span>
              </div>
              <div aria-hidden="true" className="mt-0.5 h-1.5 rounded bg-slate-100">
                <div
                  className={`h-full rounded ${option.correct ? 'bg-green-700' : 'bg-slate-500'}`}
                  style={{ width: `${(100 * option.chosen) / most}%` }}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
      <Link
        to={`/assessments/${quizId}/questions/${question.id}`}
        className="mt-1 inline-flex min-h-11 items-center text-sm underline"
      >
        {t('allAnswers')}
        <span className="sr-only">: {number}</span>
      </Link>
    </li>
  );
}
