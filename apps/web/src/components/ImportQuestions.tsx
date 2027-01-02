import type { NewQuestion, QuestionInput } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAction } from '../hooks';
import type { Imported } from '../importQuestions';
import { QuestionText } from './QuestionText';
import { Button, ErrorMessage, Field, TextArea } from './ui';

const AT_ONCE = 100;
const EXAMPLE = `What is 7 × 8?
A. 54
B. 56
C. 63
ANSWER: B`;

/** Questions from a text file of Moodle or another system. The teacher sees them before they are saved. */
export function ImportQuestions({
  save,
  onClose,
}: {
  save: (questions: NewQuestion[]) => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const [found, setFound] = useState<Imported>();
  const read = useAction(async () => {
    const { importQuestions } = await import('../importQuestions');
    setFound(importQuestions(text));
  });
  const add = useAction(async () => {
    let left = found!.questions;
    while (left.length > 0) {
      await save(left.slice(0, AT_ONCE));
      left = left.slice(AT_ONCE);
      // What is left after an error can be tried again.
      setFound({ questions: left, problems: found!.problems });
    }
    onClose();
  });
  return (
    <section
      aria-label={t('importQuestions')}
      className="mt-3 rounded border border-slate-200 bg-slate-50 p-4"
    >
      {found ? (
        <>
          <p role="status" className="font-medium">
            {t('importFound', { number: found.questions.length })}
          </p>
          {found.problems.length > 0 && (
            <div className="mt-3 rounded border border-red-300 bg-red-50 p-3 text-red-900">
              <p>{t('importProblems')}</p>
              <ul className="mt-1 list-disc ps-5">
                {found.problems.map(({ line, text }) => (
                  <li key={line} className="break-words">
                    {t('line', { number: line })}: <bdi>{text}</bdi>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <ol className="mt-2 max-h-96 divide-y divide-slate-200 overflow-y-auto" tabIndex={0}>
            {found.questions.map((question, index) => (
              <li key={index} className="py-2">
                <QuestionText question={withDefaults(question)} number={index + 1} />
              </li>
            ))}
          </ol>
          <ErrorMessage error={add.error} />
          <div className="mt-4 flex flex-wrap gap-3">
            <Button
              kind="main"
              disabled={add.busy || found.questions.length === 0}
              onClick={() => void add.run()}
            >
              {t('importAdd', { number: found.questions.length })}
            </Button>
            <Button disabled={add.busy} onClick={() => setFound(undefined)}>
              {t('back')}
            </Button>
            <Button disabled={add.busy} onClick={onClose}>
              {t('cancel')}
            </Button>
          </div>
        </>
      ) : (
        <>
          <p>{t('importHint')}</p>
          <pre dir="ltr" className="mt-3 rounded bg-white p-3 text-sm whitespace-pre-wrap">
            {EXAMPLE}
          </pre>
          <Field
            label={t('textFile')}
            type="file"
            accept=".txt,.gift,text/plain"
            onChange={({ target }) => void target.files?.[0]?.text().then(setText)}
          />
          <TextArea
            label={t('questionsAsText')}
            rows={10}
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
          <ErrorMessage error={read.error} />
          <div className="mt-4 flex flex-wrap gap-3">
            <Button
              kind="main"
              disabled={read.busy || !text.trim()}
              onClick={() => void read.run()}
            >
              {t('importRead')}
            </Button>
            <Button onClick={onClose}>{t('cancel')}</Button>
          </div>
        </>
      )}
    </section>
  );
}

/** As the server will save it. */
const withDefaults = (question: NewQuestion) =>
  ({
    points: 1,
    explanation: '',
    topic: '',
    difficulty: 'medium',
    picture: null,
    ...(question.kind === 'numeric' && { unit: '', tolerance: 0 }),
    ...question,
  }) as QuestionInput;
