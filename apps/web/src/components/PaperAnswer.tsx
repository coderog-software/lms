import type { AnswerValue, PaperQuestion } from '@coderog/contracts';
import { useTranslation } from 'react-i18next';
import { usePoints } from '../hooks';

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
  const { t } = useTranslation();
  const points = usePoints();
  const { answer, result } = question;
  const solution = result?.solution;
  const chosen = chosenOf(answer);
  const empty = chosen.length === 0;
  return (
    <li className="py-5">
      <p dir="auto" className="font-medium break-words whitespace-pre-line">
        {number}. {question.text}
      </p>
      {result && (
        <p className="text-sm text-slate-600">
          {result.points === null ? t('notMarkedYet') : points(result.points, question.points)}
        </p>
      )}
      {question.options.length > 0 ? (
        <ul className="mt-2">
          {question.options.map(({ id, text }) => {
            const right = solution?.correct.includes(id);
            return (
              <li
                key={id}
                className={`mt-1 flex flex-wrap items-baseline gap-x-3 rounded border px-3 py-2 ${
                  right ? 'border-green-700 bg-green-50' : 'border-slate-200'
                }`}
              >
                <bdi className="min-w-0 break-words">{text}</bdi>
                {chosen.includes(id) && <strong className="text-sm">{t('chosen')}</strong>}
                {right && <span className="text-sm text-green-900">✓ {t('rightAnswer')}</span>}
              </li>
            );
          })}
        </ul>
      ) : (
        <>
          <p
            dir="auto"
            className="mt-2 rounded border border-slate-200 bg-white p-3 break-words whitespace-pre-wrap"
          >
            {empty
              ? t('noAnswer')
              : question.kind === 'true_false'
                ? tick(t, chosen[0])
                : chosen[0]}
          </p>
          {solution && solution.correct.length > 0 && (
            <p className="mt-1 text-sm break-words">
              {t('rightAnswer')}:{' '}
              <bdi>
                {solution.correct
                  .map((text) => (question.kind === 'true_false' ? tick(t, text) : text))
                  .join(', ')}
              </bdi>
            </p>
          )}
        </>
      )}
      {solution?.explanation && (
        <p dir="auto" className="mt-2 break-words whitespace-pre-line">
          {solution.explanation}
        </p>
      )}
      {children ??
        (result?.feedback && (
          <p className="mt-2 break-words whitespace-pre-line">
            <strong>{t('feedback')}:</strong> <bdi>{result.feedback}</bdi>
          </p>
        ))}
    </li>
  );
}

const tick = (t: ReturnType<typeof useTranslation>['t'], text = '') =>
  t(text === 'true' ? 'true' : 'false');

function chosenOf(answer: AnswerValue): string[] {
  if (answer === null || answer === '') return [];
  return Array.isArray(answer) ? answer : [String(answer)];
}
