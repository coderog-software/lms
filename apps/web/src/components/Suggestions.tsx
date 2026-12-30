import type {
  AssessmentDetail,
  QuestionAssistantInfo,
  QuestionInput,
  SuggestedQuestions,
} from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { useAction } from '../hooks';
import { useLocalText } from './IntegrationMenu';
import { QuestionText } from './QuestionText';
import { Button, Checkbox, ErrorMessage, Field, Form, TextArea } from './ui';

const KINDS = ['single', 'multiple', 'true_false', 'short'] as const;
type Kind = (typeof KINDS)[number];

/** An assistant writes questions, and the teacher takes the good ones. */
export function Suggestions({
  quiz,
  sectionId,
  assistant,
  onChange,
  onClose,
}: {
  quiz: AssessmentDetail;
  sectionId: string | null;
  assistant: NonNullable<QuestionAssistantInfo['assistant']>;
  onChange: (quiz: AssessmentDetail) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const text = useLocalText();
  const [material, setMaterial] = useState('');
  const [count, setCount] = useState(5);
  const [kinds, setKinds] = useState<Kind[]>(['single']);
  const [items, setItems] = useState<QuestionInput[]>();
  const [chosen, setChosen] = useState<number[]>([]);
  const path = `/assessments/${quiz.id}`;
  const ask = useAction(async () => {
    const found = await api<SuggestedQuestions>('POST', `${path}/question-suggestions`, {
      material,
      count,
      kinds,
    });
    setItems(found.items);
    setChosen([]);
  });
  const add = useAction(async () => {
    // In order, and each one is saved for itself. What is left after an error can be tried again.
    let left = items ?? [];
    for (const question of chosen.toSorted((a, b) => a - b).map((at) => items![at]!)) {
      onChange(await api<AssessmentDetail>('POST', `${path}/questions`, { question, sectionId }));
      left = left.filter((one) => one !== question);
      setItems(left);
      setChosen((old) => old.slice(1).map((_, index) => index));
    }
    onClose();
  });
  return (
    <section
      aria-label={t('suggestQuestions')}
      className="mt-3 rounded border border-slate-200 bg-slate-50 p-4"
    >
      {items ? (
        <>
          <p className="font-medium">{t('checkSuggestions')}</p>
          <ul className="mt-2 divide-y divide-slate-200">
            {items.map((question, index) => (
              <li key={question.text} className="py-2">
                <Checkbox
                  label={<Suggestion question={question} />}
                  checked={chosen.includes(index)}
                  disabled={add.busy}
                  onChange={({ target }) =>
                    setChosen(
                      target.checked ? [...chosen, index] : chosen.filter((one) => one !== index),
                    )
                  }
                />
              </li>
            ))}
          </ul>
          <ErrorMessage error={add.error} />
          <div className="mt-4 flex flex-wrap gap-3">
            <Button
              kind="main"
              disabled={add.busy || chosen.length === 0}
              onClick={() => void add.run()}
            >
              {t('addChosen', { number: chosen.length })}
            </Button>
            <Button disabled={add.busy} onClick={() => setItems(undefined)}>
              {t('askAgain')}
            </Button>
            <Button onClick={onClose}>{t('cancel')}</Button>
          </div>
        </>
      ) : (
        <>
          <p>{t('suggestHint', { name: assistant.name })}</p>
          <p className="mt-2 text-sm text-slate-600">{text(assistant.dataNotice)}</p>
          <Form
            onSubmit={() => void ask.run()}
            submit={t(ask.busy ? 'thinking' : 'suggestQuestions')}
            busy={ask.busy || kinds.length === 0}
            error={ask.error}
          >
            <TextArea
              label={t('suggestMaterial')}
              hint={t('suggestMaterialHint')}
              value={material}
              onChange={(event) => setMaterial(event.target.value)}
              rows={6}
              required
              minLength={3}
              maxLength={20_000}
            />
            <Field
              label={t('howMany')}
              type="number"
              min={1}
              max={20}
              value={count || ''}
              onChange={(event) => setCount(Number(event.target.value))}
              required
            />
            <fieldset className="mt-4">
              <legend className="font-medium">{t('questionKinds')}</legend>
              {KINDS.map((kind) => (
                <Checkbox
                  key={kind}
                  label={t(`questionKind.${kind}`)}
                  checked={kinds.includes(kind)}
                  onChange={({ target }) =>
                    setKinds(
                      target.checked ? [...kinds, kind] : kinds.filter((one) => one !== kind),
                    )
                  }
                />
              ))}
            </fieldset>
          </Form>
          <div className="mt-3">
            <Button onClick={onClose}>{t('cancel')}</Button>
          </div>
        </>
      )}
    </section>
  );
}

function Suggestion({ question }: { question: QuestionInput }) {
  return (
    <>
      <QuestionText question={question} />
      {'options' in question && (
        <ul className="list-disc ps-5 text-sm" dir="auto">
          {question.options.map((option, index) => (
            <li key={index}>{option.text}</li>
          ))}
        </ul>
      )}
      {question.explanation && (
        <p className="text-sm text-slate-600" dir="auto">
          {question.explanation}
        </p>
      )}
    </>
  );
}
