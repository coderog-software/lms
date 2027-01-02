import {
  calculate,
  chooseValues,
  DIFFICULTIES,
  type Difficulty,
  fillIn,
  type FormulaVariable,
  QUESTION_KINDS,
  type Question,
  type QuestionInput,
  type QuestionKind,
} from '@coderog/contracts';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ApiError } from '../api';
import { useAction } from '../hooks';
import { uploadFile } from '../upload';
import { hasMaths, MathText } from './MathText';
import { QuestionPicture } from './QuestionPicture';
import { Button, Checkbox, ErrorMessage, Field, Form, Select, TextArea } from './ui';

interface Row {
  key: string;
  id?: string | undefined;
  text: string;
}
type Pair = Omit<Row, 'text'> & { left: string; rightId?: string | undefined; right: string };

/** Everything that any kind of question needs, so that changing the kind loses nothing. */
interface Draft {
  kind: QuestionKind;
  text: string;
  points: number;
  explanation: string;
  topic: string;
  difficulty: Difficulty;
  picture: QuestionInput['picture'];
  options: (Row & { correct: boolean })[];
  partial: boolean;
  correct: boolean;
  /** One on each line. */
  accepted: string;
  answer: string;
  tolerance: number;
  toleranceIn: 'number' | 'percent';
  unit: string;
  variables: (FormulaVariable & { key: string })[];
  pairs: Pair[];
  extras: Row[];
  items: Row[];
  fromList: boolean;
  /** One on each line. */
  words: string;
}

const newKey = () => Math.random().toString(36);
const emptyRow = (): Row => ({ key: newKey(), text: '' });
const emptyPair = (): Pair => ({ key: newKey(), left: '', right: '' });
const withKeys = <T extends { id?: string | undefined }>(rows: T[]) =>
  rows.map((row, index) => ({ key: row.id ?? String(index), ...row }));
const lines = (text: string) => text.split('\n').filter((line) => line.trim());

function toDraft(question?: QuestionInput): Draft {
  const numeric = question?.kind === 'numeric' ? question : null;
  const matching = question?.kind === 'matching' ? question : null;
  const blanks = question?.kind === 'blanks' ? question : null;
  return {
    kind: question?.kind ?? 'single',
    text: question?.text ?? '',
    points: question?.points ?? 1,
    explanation: question?.explanation ?? '',
    topic: question?.topic ?? '',
    difficulty: question?.difficulty ?? 'medium',
    picture: question?.picture ?? null,
    options:
      question && 'options' in question
        ? withKeys(question.options)
        : [true, false, false, false].map((correct) => ({ ...emptyRow(), correct })),
    partial: question && 'partial' in question ? question.partial : false,
    correct: question?.kind === 'true_false' ? question.correct : true,
    accepted: question?.kind === 'short' ? question.accepted.join('\n') : '',
    answer: numeric?.answer ?? '',
    tolerance: numeric?.tolerance ?? 0,
    toleranceIn: numeric?.toleranceIn ?? 'number',
    unit: numeric?.unit ?? '',
    variables: (numeric?.variables ?? []).map((one) => ({ ...one, key: one.name })),
    pairs: matching ? withKeys(matching.pairs) : [emptyPair(), emptyPair(), emptyPair()],
    extras: matching ? withKeys(matching.extras) : [],
    items:
      question?.kind === 'ordering'
        ? withKeys(question.items)
        : [emptyRow(), emptyRow(), emptyRow()],
    fromList: blanks?.fromList ?? false,
    words: blanks?.extras.join('\n') ?? '',
  };
}

function toQuestion(draft: Draft): QuestionInput {
  const { kind, text, points, explanation, topic, difficulty, picture, partial } = draft;
  const base = { text, points, explanation, topic, difficulty, picture };
  const filled = (rows: Row[]) =>
    rows.filter((row) => row.text.trim()).map(({ id, text }) => ({ ...(id && { id }), text }));
  switch (kind) {
    case 'single':
    case 'multiple': {
      const options = draft.options
        .filter((option) => option.text.trim())
        .map(({ id, text, correct }) => ({ ...(id && { id }), text, correct }));
      return kind === 'single' ? { ...base, kind, options } : { ...base, kind, options, partial };
    }
    case 'true_false':
      return { ...base, kind, correct: draft.correct };
    case 'short':
      return { ...base, kind, accepted: lines(draft.accepted) };
    case 'numeric': {
      const { answer, tolerance, toleranceIn, unit } = draft;
      const variables = draft.variables.map(({ name, min, max, step }) => ({
        name,
        min,
        max,
        step,
      }));
      return { ...base, kind, answer, tolerance, toleranceIn, unit, variables };
    }
    case 'matching': {
      const pairs = draft.pairs
        .filter(({ left, right }) => left.trim() || right.trim())
        .map(({ id, left, rightId, right }) => ({
          ...(id && { id }),
          left,
          ...(rightId && { rightId }),
          right,
        }));
      return { ...base, kind, pairs, extras: filled(draft.extras), partial };
    }
    case 'ordering':
      return { ...base, kind, items: filled(draft.items), partial };
    case 'blanks':
      return {
        ...base,
        kind,
        fromList: draft.fromList,
        extras: draft.fromList ? lines(draft.words) : [],
        partial,
      };
    case 'essay':
      return { ...base, kind };
  }
}

export function QuestionForm({
  courseId,
  question,
  fixed = false,
  submit,
  busy,
  error,
  onSubmit,
  onCancel,
}: {
  /** Where its picture is kept. */
  courseId: string;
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
  const { kind } = draft;
  return (
    <div className="mt-3 rounded border border-slate-200 bg-slate-50 p-4">
      <Form onSubmit={() => onSubmit(toQuestion(draft))} submit={submit} busy={busy} error={error}>
        <Select
          label={t('questionKind')}
          autoFocus
          disabled={fixed}
          value={kind}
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
          {...(kind === 'blanks' && { hint: t('gapsHint') })}
          {...(kind === 'numeric' && { hint: t('valuesInTextHint') })}
          rows={3}
          value={draft.text}
          onChange={(event) => change({ text: event.target.value })}
          required
          maxLength={5000}
        />
        {hasMaths(draft.text) && (
          <p dir="auto" className="mt-2 rounded bg-white p-3 break-words whitespace-pre-line">
            <MathText text={draft.text} />
          </p>
        )}
        {(kind === 'single' || kind === 'multiple') && (
          <Options
            many={kind === 'multiple'}
            fixed={fixed}
            value={draft.options}
            onChange={(options) => change({ options })}
          />
        )}
        {kind === 'true_false' && (
          <Select
            label={t('rightAnswer')}
            value={String(draft.correct)}
            onChange={(event) => change({ correct: event.target.value === 'true' })}
          >
            <option value="true">{t('true')}</option>
            <option value="false">{t('false')}</option>
          </Select>
        )}
        {kind === 'short' && (
          <TextArea
            label={t('acceptedAnswers')}
            hint={t('acceptedAnswersHint')}
            rows={3}
            value={draft.accepted}
            onChange={(event) => change({ accepted: event.target.value })}
            required
          />
        )}
        {kind === 'numeric' && <Numeric draft={draft} fixed={fixed} change={change} />}
        {kind === 'matching' && (
          <>
            <Pairs fixed={fixed} value={draft.pairs} onChange={(pairs) => change({ pairs })} />
            {(!fixed || draft.extras.length > 0) && (
              <Rows
                legend={t('extraChoices')}
                hint={t('extraChoicesHint')}
                name={(number) => t('extraChoice', { number })}
                add={t('addExtraChoice')}
                fixed={fixed}
                max={10}
                value={draft.extras}
                onChange={(extras) => change({ extras })}
              />
            )}
          </>
        )}
        {kind === 'ordering' && (
          <Rows
            legend={t('items')}
            hint={t('itemsHint')}
            name={(number) => t('item', { number })}
            add={t('addItem')}
            fixed={fixed}
            required={2}
            max={20}
            value={draft.items}
            onChange={(items) => change({ items })}
          />
        )}
        {kind === 'blanks' && (
          <div className="mt-4">
            <Checkbox
              label={t('gapsFromList')}
              disabled={fixed}
              checked={draft.fromList}
              onChange={(event) => change({ fromList: event.target.checked })}
            />
            {draft.fromList && (
              <TextArea
                label={t('extraWords')}
                hint={t('extraWordsHint')}
                rows={2}
                value={draft.words}
                onChange={(event) => change({ words: event.target.value })}
              />
            )}
          </div>
        )}
        {kind === 'essay' && <p className="mt-4">{t('essayHint')}</p>}
        {['multiple', 'matching', 'ordering', 'blanks'].includes(kind) && (
          <div className="mt-3">
            <Checkbox
              label={t(kind === 'multiple' ? 'partialMultiple' : 'partial')}
              checked={draft.partial}
              onChange={(event) => change({ partial: event.target.checked })}
            />
          </div>
        )}
        <Field
          label={t('points')}
          type="number"
          min={0}
          max={1000}
          step={0.25}
          value={Number.isNaN(draft.points) ? '' : draft.points}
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
        <details className="mt-4" open={Boolean(draft.picture)}>
          <summary className="min-h-11 cursor-pointer py-2 font-medium">
            {t('pictureAndTopic')}
          </summary>
          <Picture
            courseId={courseId}
            value={draft.picture}
            onChange={(picture) => change({ picture })}
          />
          <Field
            label={t('topic')}
            hint={t('topicHint')}
            dir="auto"
            value={draft.topic}
            maxLength={100}
            onChange={(event) => change({ topic: event.target.value })}
          />
          <Select
            label={t('difficulty')}
            value={draft.difficulty}
            onChange={(event) => change({ difficulty: event.target.value as Difficulty })}
          >
            {DIFFICULTIES.map((difficulty) => (
              <option key={difficulty} value={difficulty}>
                {t(`difficulty.${difficulty}`)}
              </option>
            ))}
          </Select>
          <p className="mt-4 text-sm text-slate-600">{t('mathsHint')}</p>
        </details>
      </Form>
      <div className="mt-3">
        <Button onClick={onCancel}>{t('cancel')}</Button>
      </div>
    </div>
  );
}

const INPUT = 'block min-h-11 w-full min-w-0 rounded border border-slate-500 bg-white px-3';

/** Replaces one of several rows. */
const replaced = <T,>(rows: T[], index: number, part: Partial<T>): T[] =>
  rows.map((row, at) => (at === index ? { ...row, ...part } : row));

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
            className={INPUT}
            aria-label={t('option', { number: index + 1 })}
            value={option.text}
            // An option that is marked as right cannot be left empty.
            required={fixed || option.correct || index < 2}
            maxLength={1000}
            onChange={(event) => onChange(replaced(value, index, { text: event.target.value }))}
          />
        </div>
      ))}
      {!fixed && (
        <div className="mt-3">
          <Button
            disabled={value.length >= 10}
            onClick={() => onChange([...value, { ...emptyRow(), correct: false }])}
          >
            {t('addOption')}
          </Button>
        </div>
      )}
    </fieldset>
  );
}

/** Texts below each other. Empty ones are left out. */
function Rows({
  legend,
  hint,
  name,
  add,
  fixed,
  required = 0,
  max,
  value,
  onChange,
}: {
  legend: string;
  hint: string;
  name: (number: number) => string;
  add: string;
  fixed: boolean;
  /** So many of them must be filled in. */
  required?: number;
  max: number;
  value: Row[];
  onChange: (rows: Row[]) => void;
}) {
  return (
    <fieldset className="mt-4">
      <legend className="font-medium">{legend}</legend>
      <p className="text-sm text-slate-600">{hint}</p>
      {value.map((row, index) => (
        <input
          key={row.key}
          dir="auto"
          className={`mt-2 ${INPUT}`}
          aria-label={name(index + 1)}
          value={row.text}
          required={fixed || index < required}
          maxLength={200}
          onChange={(event) => onChange(replaced(value, index, { text: event.target.value }))}
        />
      ))}
      {!fixed && (
        <div className="mt-3">
          <Button disabled={value.length >= max} onClick={() => onChange([...value, emptyRow()])}>
            {add}
          </Button>
        </div>
      )}
    </fieldset>
  );
}

function Pairs({
  fixed,
  value,
  onChange,
}: {
  fixed: boolean;
  value: Pair[];
  onChange: (pairs: Pair[]) => void;
}) {
  const { t } = useTranslation();
  return (
    <fieldset className="mt-4">
      <legend className="font-medium">{t('pairs')}</legend>
      <p className="text-sm text-slate-600">{t('pairsHint')}</p>
      {value.map((pair, index) => (
        <div key={pair.key} className="mt-2 grid grid-cols-2 gap-2">
          {(['left', 'right'] as const).map((side) => (
            <input
              key={side}
              dir="auto"
              className={INPUT}
              aria-label={t(`pair.${side}`, { number: index + 1 })}
              value={pair[side]}
              required={fixed || index < 2 || Boolean(pair.left.trim() || pair.right.trim())}
              maxLength={200}
              onChange={(event) => onChange(replaced(value, index, { [side]: event.target.value }))}
            />
          ))}
        </div>
      ))}
      {!fixed && (
        <div className="mt-3">
          <Button disabled={value.length >= 20} onClick={() => onChange([...value, emptyPair()])}>
            {t('addPair')}
          </Button>
        </div>
      )}
    </fieldset>
  );
}

function Numeric({
  draft,
  fixed,
  change,
}: {
  draft: Draft;
  fixed: boolean;
  change: (part: Partial<Draft>) => void;
}) {
  const { t, i18n } = useTranslation();
  const { variables } = draft;
  const [example, setExample] = useState<Record<string, number>>({});
  const usable = variables.filter(({ min, max, step }) => min < max && step > 0);
  const values = chooseValues(usable, (name) => example[name] ?? 0.5);
  const result = calculate(draft.answer, values);
  const setVariable = (index: number, part: Partial<FormulaVariable>) =>
    change({
      variables: variables.map((one, at) => (at === index ? { ...one, ...part } : one)),
    });
  return (
    <>
      <Field
        label={t('numberOrFormula')}
        hint={t('formulaHint')}
        dir="ltr"
        autoComplete="off"
        value={draft.answer}
        maxLength={300}
        onChange={(event) => change({ answer: event.target.value })}
        required
      />
      <fieldset className="mt-4">
        <legend className="font-medium">{t('variables')}</legend>
        <p className="text-sm text-slate-600">{t('variablesHint')}</p>
        {variables.map((variable, index) => (
          <div
            key={variable.key}
            className="mt-2 grid grid-cols-2 items-end gap-2 sm:grid-cols-[1fr_1fr_1fr_1fr_auto]"
          >
            <label className="text-sm">
              {t('variableName')}
              <input
                dir="ltr"
                className={INPUT}
                value={variable.name}
                disabled={fixed}
                required
                pattern="[a-z][a-z0-9]{0,9}"
                autoCapitalize="none"
                onChange={(event) => setVariable(index, { name: event.target.value })}
              />
            </label>
            {(['min', 'max', 'step'] as const).map((part) => (
              <label key={part} className="text-sm">
                {t(`variable.${part}`)}
                <input
                  type="number"
                  step="any"
                  className={INPUT}
                  value={Number.isNaN(variable[part]) ? '' : variable[part]}
                  disabled={fixed}
                  required
                  onChange={(event) => setVariable(index, { [part]: event.target.valueAsNumber })}
                />
              </label>
            ))}
            {!fixed && (
              <Button
                onClick={() => change({ variables: variables.filter((one) => one !== variable) })}
              >
                {t('remove')}
                <span className="sr-only">: {variable.name}</span>
              </Button>
            )}
          </div>
        ))}
        {!fixed && (
          <div className="mt-3">
            <Button
              disabled={variables.length >= 10}
              onClick={() => {
                const taken = variables.map(({ name }) => name);
                // Not e, which is a number of its own in formulas.
                const name = [...'abcdfghijklm'].find((letter) => !taken.includes(letter))!;
                change({
                  variables: [...variables, { key: newKey(), name, min: 1, max: 10, step: 1 }],
                });
              }}
            >
              {t('addVariable')}
            </Button>
          </div>
        )}
      </fieldset>
      {draft.answer.trim() !== '' && (
        <div role="status" className="mt-4 rounded bg-white p-3 break-words">
          {result === null ? (
            <p className="text-red-900">{t('error.wrong_formula')}</p>
          ) : (
            (variables.length > 0 || !/^[-\d.]+$/.test(draft.answer.trim())) && (
              <>
                <p className="font-medium">{t('example')}</p>
                <p dir="auto" className="whitespace-pre-line">
                  <MathText text={fillIn(draft.text, values)} />
                </p>
                <p>
                  {t('rightAnswer')}:{' '}
                  <bdi>
                    {new Intl.NumberFormat(i18n.language, { maximumSignificantDigits: 10 }).format(
                      result,
                    )}{' '}
                    {draft.unit}
                  </bdi>
                </p>
              </>
            )
          )}
          {variables.length > 0 && (
            <div className="mt-2">
              <Button
                onClick={() =>
                  setExample(Object.fromEntries(variables.map(({ name }) => [name, Math.random()])))
                }
              >
                {t('anotherExample')}
              </Button>
            </div>
          )}
        </div>
      )}
      <div className="grid gap-x-4 sm:grid-cols-3">
        <Field
          label={t('tolerance')}
          type="number"
          min={0}
          step="any"
          value={Number.isNaN(draft.tolerance) ? '' : draft.tolerance}
          onChange={(event) => change({ tolerance: event.target.valueAsNumber })}
          required
        />
        <Select
          label={t('toleranceIn')}
          value={draft.toleranceIn}
          onChange={(event) => change({ toleranceIn: event.target.value as Draft['toleranceIn'] })}
        >
          <option value="number">{t('toleranceIn.number')}</option>
          <option value="percent">{t('toleranceIn.percent')}</option>
        </Select>
        <Field
          label={t('unit')}
          dir="auto"
          value={draft.unit}
          maxLength={30}
          onChange={(event) => change({ unit: event.target.value })}
        />
      </div>
    </>
  );
}

function Picture({
  courseId,
  value,
  onChange,
}: {
  courseId: string;
  value: Draft['picture'];
  onChange: (picture: Draft['picture']) => void;
}) {
  const { t } = useTranslation();
  const [percent, setPercent] = useState(0);
  const upload = useAction(async (file: File) => {
    setPercent(0);
    const { id } = await uploadFile(`/courses/${courseId}/pictures`, file, setPercent);
    onChange({ fileId: id, alt: '' });
  });
  if (value) {
    return (
      <>
        <QuestionPicture picture={value} />
        <Field
          label={t('pictureText')}
          hint={t('pictureTextHint')}
          dir="auto"
          value={value.alt}
          maxLength={500}
          onChange={(event) => onChange({ ...value, alt: event.target.value })}
        />
        <div className="mt-3">
          <Button onClick={() => onChange(null)}>{t('removePicture')}</Button>
        </div>
      </>
    );
  }
  return (
    <>
      <Field
        label={t('picture')}
        type="file"
        accept=".png,.jpg,.jpeg,.gif,.webp"
        disabled={upload.busy}
        onChange={({ target }) => {
          const [file] = target.files ?? [];
          // Choosing the same file again must work after an error.
          target.value = '';
          if (file) void upload.run(file);
        }}
      />
      <p role="status">
        {upload.busy && (percent < 100 ? t('uploading', { percent }) : t('checkingFile'))}
      </p>
      <ErrorMessage error={upload.error} />
    </>
  );
}
