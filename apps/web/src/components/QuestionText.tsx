import { type Question, type QuestionInput } from '@coderog/contracts';
import { useTranslation } from 'react-i18next';
import { usePoints } from '../hooks';
import { MathText } from './MathText';
import { QuestionPicture } from './QuestionPicture';

/** The right answers in a few words. Gaps have them in the text already. */
function useRightAnswers(): (question: QuestionInput) => string[] {
  const { t } = useTranslation();
  return (question) => {
    switch (question.kind) {
      case 'single':
      case 'multiple':
        return question.options.filter(({ correct }) => correct).map(({ text }) => text);
      case 'true_false':
        return [t(question.correct ? 'true' : 'false')];
      case 'short':
        return question.accepted;
      case 'numeric':
        return [`${question.answer} ${question.unit}`.trim()];
      case 'matching':
        return question.pairs.map(({ left, right }) => `${left} – ${right}`);
      case 'ordering':
        return question.items.map(({ text }, index) => `${index + 1}. ${text}`);
      case 'blanks':
      case 'essay':
        return [];
    }
  };
}

/** One question with its right answer. */
export function QuestionText({
  question,
  number,
  cancelled = false,
}: {
  question: QuestionInput;
  number?: number;
  cancelled?: Question['cancelled'];
}) {
  const { t } = useTranslation();
  const points = usePoints();
  const right = useRightAnswers()(question);
  const facts = [
    t(`questionKind.${question.kind}`),
    points(question.points),
    question.topic,
    question.difficulty !== 'medium' && t(`difficulty.${question.difficulty}`),
  ].filter(Boolean);
  return (
    <>
      <p dir="auto" className="font-medium break-words whitespace-pre-line">
        {number && `${number}. `}
        <MathText text={question.text} />
      </p>
      <QuestionPicture picture={question.picture} />
      <p className="text-sm break-words text-slate-600">
        <bdi>{facts.join(' · ')}</bdi>
        {right.length > 0 && (
          <>
            {' · '}
            {t('rightAnswer')}:{' '}
            <bdi>
              <MathText text={right.join(', ')} />
            </bdi>
          </>
        )}
      </p>
      {cancelled && <p className="text-sm font-semibold">{t('questionCancelled')}</p>}
    </>
  );
}
