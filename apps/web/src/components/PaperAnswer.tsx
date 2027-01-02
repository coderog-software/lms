import type { PaperQuestion } from '@coderog/contracts';
import { useTranslation } from 'react-i18next';
import { isAnswered } from '../exam';
import { usePoints } from '../hooks';
import { GAPS_ALL, partsOf } from './AnswerInput';
import { MathText } from './MathText';
import { QuestionPicture } from './QuestionPicture';

/** A question with what the student answered, and the right answer when it may be seen. */
export function PaperAnswer({
  question,
  number,
  children,
}: {
  question: PaperQuestion;
  number: number;
  children?: React.ReactNode;
}) {
  return (
    <li className="py-5">
      <AnswerResult question={question} number={number}>
        {children}
      </AnswerResult>
    </li>
  );
}

export function AnswerResult({
  question,
  number,
  children,
}: {
  question: PaperQuestion;
  number?: number;
  children?: React.ReactNode;
}) {
  const { t } = useTranslation();
  const points = usePoints();
  const { result } = question;
  return (
    <>
      <p dir="auto" className="font-medium break-words whitespace-pre-line">
        {number !== undefined && `${number}. `}
        <MathText
          text={
            question.kind === 'blanks' ? question.text.replace(GAPS_ALL, '($1)') : question.text
          }
        />
      </p>
      <QuestionPicture picture={question.picture} />
      {result && (
        <p className="text-sm text-slate-600">
          {result.points === null ? t('notMarkedYet') : points(result.points, question.points)}
          {result.cancelled && ` · ${t('questionCancelled')}`}
        </p>
      )}
      <Given question={question} />
      {result?.solution?.explanation && (
        <p dir="auto" className="mt-2 break-words whitespace-pre-line">
          <MathText text={result.solution.explanation} />
        </p>
      )}
      {children ??
        (result?.feedback && (
          <p className="mt-2 break-words whitespace-pre-line">
            <strong>{t('feedback')}:</strong> <bdi>{result.feedback}</bdi>
          </p>
        ))}
    </>
  );
}

/** The answer, next to the right one. */
function Given({ question }: { question: PaperQuestion }) {
  const { t } = useTranslation();
  const { kind, answer, options, choices, unit, result } = question;
  const solution = result?.solution;
  if (kind === 'single' || kind === 'multiple') {
    const chosen = Array.isArray(answer) ? answer : [answer];
    return (
      <ul className="mt-2">
        {options.map(({ id, text }) => {
          const right = solution?.correct.includes(id);
          return (
            <li key={id} className={boxStyle(right)}>
              <bdi className="min-w-0 break-words">
                <MathText text={text} />
              </bdi>
              {chosen.includes(id) && <strong className="text-sm">{t('chosen')}</strong>}
              {right && <span className="text-sm text-green-900">✓ {t('rightAnswer')}</span>}
            </li>
          );
        })}
      </ul>
    );
  }
  if (kind === 'matching' || kind === 'blanks') {
    const parts = partsOf(answer);
    const textOf = new Map(choices.map(({ id, text }) => [id, text]));
    const nameOf = (id = '') => (kind === 'matching' ? textOf.get(id) : id) ?? '';
    const rows =
      kind === 'matching'
        ? options
        : [...question.text.matchAll(GAPS_ALL)].map(([, id = '']) => ({ id, text: `(${id})` }));
    return (
      <ul className="mt-2">
        {rows.map(({ id, text }) => {
          const wanted = solution?.matches[id];
          // Which writings of a gap are right is for the server to say, so both are shown.
          const right = wanted !== undefined && kind === 'matching' && wanted === parts[id];
          return (
            <li key={id} className={boxStyle(right)}>
              <bdi className="min-w-0 break-words">
                <MathText text={text} />
              </bdi>
              <strong className="min-w-0 break-words">
                <bdi>{parts[id] ? <MathText text={nameOf(parts[id])} /> : t('noAnswer')}</bdi>
              </strong>
              {right ? (
                <span className="text-sm text-green-900">✓ {t('rightAnswer')}</span>
              ) : (
                wanted !== undefined && (
                  <span className="text-sm">
                    {t('rightAnswer')}:{' '}
                    <bdi>
                      <MathText text={nameOf(wanted)} />
                    </bdi>
                  </span>
                )
              )}
            </li>
          );
        })}
      </ul>
    );
  }
  if (kind === 'ordering') {
    const textOf = new Map(options.map(({ id, text }) => [id, text]));
    const line = (ids: string[]) =>
      ids.map((id, index) => (
        <li key={id} className="break-words">
          {index + 1}.{' '}
          <bdi>
            <MathText text={textOf.get(id) ?? ''} />
          </bdi>
        </li>
      ));
    return (
      <div className="mt-2 grid gap-3 sm:grid-cols-2">
        <div className="rounded border border-slate-200 bg-white p-3">
          <p className="text-sm font-medium">{t('answer')}</p>
          {Array.isArray(answer) ? <ol>{line(answer)}</ol> : <p>{t('noAnswer')}</p>}
        </div>
        {solution && (
          <div className="rounded border border-green-700 bg-green-50 p-3">
            <p className="text-sm font-medium">{t('rightAnswer')}</p>
            <ol>{line(solution.correct)}</ol>
          </div>
        )}
      </div>
    );
  }
  const show = (text: string) =>
    kind === 'true_false' ? t(text === 'true' ? 'true' : 'false') : `${text} ${unit}`.trim();
  return (
    <>
      <p
        dir="auto"
        className="mt-2 rounded border border-slate-200 bg-white p-3 break-words whitespace-pre-wrap"
      >
        {typeof answer !== 'object' && isAnswered(answer) ? show(String(answer)) : t('noAnswer')}
      </p>
      {solution && solution.correct.length > 0 && (
        <p className="mt-1 text-sm break-words">
          {t('rightAnswer')}: <bdi>{solution.correct.map(show).join(', ')}</bdi>
        </p>
      )}
    </>
  );
}

const boxStyle = (right: boolean | undefined) =>
  `mt-1 flex flex-wrap items-baseline gap-x-3 rounded border px-3 py-2 ${
    right ? 'border-green-700 bg-green-50' : 'border-slate-200'
  }`;
