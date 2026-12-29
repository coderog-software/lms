import type { QuestionInput } from '@coderog/contracts';
import { useTranslation } from 'react-i18next';
import { usePoints } from '../hooks';

/** One question with its right answer. */
export function QuestionText({ question, number }: { question: QuestionInput; number?: number }) {
  const { t } = useTranslation();
  const points = usePoints();
  const right =
    'options' in question
      ? question.options.filter(({ correct }) => correct).map(({ text }) => text)
      : question.kind === 'true_false'
        ? [t(question.correct ? 'true' : 'false')]
        : question.kind === 'short'
          ? question.accepted
          : [];
  return (
    <>
      <p dir="auto" className="font-medium break-words whitespace-pre-line">
        {number && `${number}. `}
        {question.text}
      </p>
      <p className="text-sm break-words text-slate-600">
        {t(`questionKind.${question.kind}`)} · {points(question.points)}
        {right.length > 0 && (
          <>
            {' · '}
            {t('rightAnswer')}: <bdi>{right.join(', ')}</bdi>
          </>
        )}
      </p>
    </>
  );
}
