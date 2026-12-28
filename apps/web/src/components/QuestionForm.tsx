import {
  QUESTION_KINDS,
  type Question,
  type QuestionInput,
  type QuestionKind,
} from '@coderog/contracts';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ApiError } from '../api';
import { Button, Field, Form, Select, TextArea } from './ui';

/** Everything that any kind of question needs, so that changing the kind loses nothing. */
interface Draft {
  kind: QuestionKind;
  text: string;
  points: number;
  explanation: string;
  options: { key: string; id?: string | undefined; text: string; correct: boolean }[];
  correct: boolean;
  /** One on each line. */
  accepted: string;
}

const emptyOption = () => ({ key: Math.random().toString(36), text: '', correct: false });

function toDraft(question?: QuestionInput): Draft {
  return {
    kind: question?.kind ?? 'single',
    text: question?.text ?? '',
    points: question?.points ?? 1,
    explanation: question?.explanation ?? '',
    options:
      question && 'options' in question
        ? question.options.map((option, index) => ({ key: option.id ?? String(index), ...option }))
        : [{ ...emptyOption(), correct: true }, emptyOption(), emptyOption(), emptyOption()],
    correct: question?.kind === 'true_false' ? question.correct : true,
    accepted: question?.kind === 'short' ? question.accepted.join('\n') : '',
  };
}

function toQuestion({ kind, text, points, explanation, ...draft }: Draft): QuestionInput {
  const base = { text, points, explanation };
  switch (kind) {
    case 'single':
    case 'multiple': {
      const options = draft.options
        .filter((option) => option.text.trim())
        .map(({ id, text, correct }) => ({ ...(id && { id }), text, correct }));
      return { ...base, kind, options };
    }
    case 'true_false':
      return { ...base, kind, correct: draft.correct };
    case 'short':
      return {
        ...base,
        kind,
        accepted: draft.accepted.split('\n').filter((line) => line.trim()),
      };
    case 'essay':
      return { ...base, kind };
  }
}

export function QuestionForm({
  question,
  fixed = false,
  submit,
  busy,
  error,
  onSubmit,
  onCancel,
}: {
  question?: Question['question'];
  /** Students have started: only corrections are possible. */
  fixed?: boolean;
  submit: string;
  busy: boolean;
  error: ApiError | null;
  onSubmit: (question: QuestionInput) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(() => toDraft(question));
  const change = (part: Partial<Draft>) => setDraft((before) => ({ ...before, ...part }));
  const choices = draft.kind === 'single' || draft.kind === 'multiple';
  return (
    <div className="mt-3 rounded border border-slate-200 bg-slate-50 p-4">
      <Form onSubmit={() => onSubmit(toQuestion(draft))} submit={submit} busy={busy} error={error}>
        <Select
          label={t('questionKind')}
          autoFocus
          disabled={fixed}
          value={draft.kind}
          onChange={(event) => {
            const kind = event.target.value as QuestionKind;
            const first = draft.options.findIndex(({ correct }) => correct);
            change({
              kind,
              // One right answer has to be left.
              ...(kind === 'single' && {
                options: draft.options.map((option, index) => ({
                  ...option,
                  correct: index === Math.max(0, first),
                })),
              }),
            });
          }}
        >
          {QUESTION_KINDS.map((kind) => (
            <option key={kind} value={kind}>
              {t(`questionKind.${kind}`)}
            </option>
          ))}
        </Select>
        <TextArea
          label={t('question')}
          rows={3}
          value={draft.text}
          onChange={(event) => change({ text: event.target.value })}
          required
          maxLength={5000}
        />
        {choices && (
          <Options
            many={draft.kind === 'multiple'}
            fixed={fixed}
            value={draft.options}
            onChange={(options) => change({ options })}
          />
        )}
        {draft.kind === 'true_false' && (
          <Select
            label={t('rightAnswer')}
            value={String(draft.correct)}
            onChange={(event) => change({ correct: event.target.value === 'true' })}
          >
            <option value="true">{t('true')}</option>
            <option value="false">{t('false')}</option>
          </Select>
        )}
        {draft.kind === 'short' && (
          <TextArea
            label={t('acceptedAnswers')}
            hint={t('acceptedAnswersHint')}
            rows={3}
            value={draft.accepted}
            onChange={(event) => change({ accepted: event.target.value })}
            required
          />
        )}
        {draft.kind === 'essay' && <p className="mt-4">{t('essayHint')}</p>}
        <Field
          label={t('points')}
          type="number"
          min={0}
          max={1000}
          step={0.25}
          value={draft.points}
          onChange={(event) => change({ points: event.target.valueAsNumber })}
          required
        />
        <TextArea
          label={t('explanation')}
          hint={t('explanationHint')}
          rows={2}
          value={draft.explanation}
          onChange={(event) => change({ explanation: event.target.value })}
          maxLength={2000}
        />
      </Form>
      <div className="mt-3">
        <Button onClick={onCancel}>{t('cancel')}</Button>
      </div>
    </div>
  );
}

function Options({
  many,
  fixed,
  value,
  onChange,
}: {
  many: boolean;
  fixed: boolean;
  value: Draft['options'];
  onChange: (options: Draft['options']) => void;
}) {
  const { t } = useTranslation();
  const name = useId();
  const mark = (index: number, correct: boolean) =>
    onChange(
      value.map((option, at) =>
        at === index ? { ...option, correct } : many ? option : { ...option, correct: false },
      ),
    );
  return (
    <fieldset className="mt-4">
      <legend className="font-medium">{t('options')}</legend>
      <p className="text-sm text-slate-600">{t(many ? 'optionsHintMany' : 'optionsHint')}</p>
      {value.map((option, index) => (
        <div key={option.key} className="mt-2 flex items-center gap-2">
          <input
            type={many ? 'checkbox' : 'radio'}
            name={name}
            className="size-5 shrink-0 accent-(--brand)"
            aria-label={t('optionIsRight', { number: index + 1 })}
            checked={option.correct}
            onChange={(event) => mark(index, event.target.checked)}
          />
          <input
            dir="auto"
            className="block min-h-11 w-full min-w-0 rounded border border-slate-500 bg-white px-3"
            aria-label={t('option', { number: index + 1 })}
            value={option.text}
            // An option that is marked as right cannot be left empty.
            required={fixed || option.correct || index < 2}
            maxLength={1000}
            onChange={(event) =>
              onChange(
                value.map((other, at) =>
                  at === index ? { ...other, text: event.target.value } : other,
                ),
              )
            }
          />
        </div>
      ))}
      {!fixed && (
        <div className="mt-3">
          <Button disabled={value.length >= 10} onClick={() => onChange([...value, emptyOption()])}>
            {t('addOption')}
          </Button>
        </div>
      )}
    </fieldset>
  );
}
