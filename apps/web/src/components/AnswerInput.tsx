import type { AnswerValue, PaperQuestion } from '@coderog/contracts';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { hasMaths, MathText } from './MathText';
import { Button, Checkbox } from './ui';

interface Props {
  question: PaperQuestion;
  value: AnswerValue;
  onChange: (value: AnswerValue) => void;
}

const INPUT = 'min-h-11 min-w-0 rounded border border-slate-500 bg-white px-3';
/** Enter must not hand in the whole exam. */
const noSubmit = (event: React.KeyboardEvent) => event.key === 'Enter' && event.preventDefault();

/** The gaps of a text, such as `[[1]]`. */
const GAPS = /\[\[(\d+)\]\]/;
export const GAPS_ALL = new RegExp(GAPS, 'g');

/** Where the student writes, chooses or sorts. The question itself is above it. */
export function AnswerInput({ question, value, onChange }: Props) {
  const { t } = useTranslation();
  const { id, kind, options, unit } = question;
  switch (kind) {
    case 'single':
    case 'true_false': {
      const choices =
        kind === 'single'
          ? options
          : (['true', 'false'] as const).map((id) => ({ id, text: t(id) }));
      return choices.map((option) => (
        <label key={option.id} className="flex min-h-11 items-center gap-3">
          <input
            type="radio"
            name={id}
            className="size-5 shrink-0 accent-(--brand)"
            checked={
              value === option.id || (kind === 'true_false' && value === (option.id === 'true'))
            }
            onChange={() => onChange(kind === 'single' ? option.id : option.id === 'true')}
          />
          <bdi className="min-w-0 break-words">
            <MathText text={option.text} />
          </bdi>
        </label>
      ));
    }
    case 'multiple': {
      const chosen = Array.isArray(value) ? value : [];
      return options.map((option) => (
        <Checkbox
          key={option.id}
          label={
            <bdi>
              <MathText text={option.text} />
            </bdi>
          }
          checked={chosen.includes(option.id)}
          onChange={({ target }) =>
            onChange(
              target.checked
                ? [...chosen, option.id]
                : chosen.filter((other) => other !== option.id),
            )
          }
        />
      ));
    }
    case 'short':
    case 'numeric':
      return (
        <div className="flex items-center gap-2">
          <input
            dir="auto"
            autoComplete="off"
            aria-label={unit ? `${t('yourAnswer')} (${unit})` : t('yourAnswer')}
            {...(kind === 'numeric' && { inputMode: 'text' as const })}
            className={`block w-full ${kind === 'numeric' ? 'max-w-60' : ''} ${INPUT}`}
            value={typeof value === 'string' ? value : ''}
            maxLength={kind === 'numeric' ? 100 : 500}
            onKeyDown={noSubmit}
            onChange={(event) => onChange(event.target.value)}
          />
          {unit && <bdi aria-hidden="true">{unit}</bdi>}
        </div>
      );
    case 'essay':
      return (
        <textarea
          dir="auto"
          aria-label={t('yourAnswer')}
          className="block w-full rounded border border-slate-500 bg-white px-3 py-2"
          rows={8}
          value={typeof value === 'string' ? value : ''}
          maxLength={20_000}
          onChange={(event) => onChange(event.target.value)}
        />
      );
    case 'matching':
      return <Matching question={question} value={value} onChange={onChange} />;
    case 'ordering':
      return <Ordering question={question} value={value} onChange={onChange} />;
    case 'blanks':
      return <Gaps question={question} value={value} onChange={onChange} />;
  }
}

/** An answer with a part for each pair or gap. */
export const partsOf = (value: AnswerValue): Record<string, string> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {};

/** With this part changed. Nothing at all is no answer. */
function withPart(value: AnswerValue, id: string, part: string): AnswerValue {
  const next = { ...partsOf(value), [id]: part };
  if (part === '') delete next[id];
  return Object.keys(next).length > 0 ? next : null;
}

function Matching({ question: { options, choices }, value, onChange }: Props) {
  const { t } = useTranslation();
  const parts = partsOf(value);
  // A list to choose from cannot show formulas, so it has numbers instead.
  const numbered = choices.some(({ text }) => hasMaths(text));
  return (
    <>
      {numbered && (
        <ol className="mb-3 list-inside list-decimal">
          {choices.map(({ id, text }) => (
            <li key={id}>
              <bdi>
                <MathText text={text} />
              </bdi>
            </li>
          ))}
        </ol>
      )}
      {options.map(({ id, text }) => (
        <label key={id} className="mt-2 grid items-center gap-x-4 gap-y-1 sm:grid-cols-2">
          <bdi className="min-w-0 break-words">
            <MathText text={text} />
          </bdi>
          <select
            className={`w-full ${INPUT}`}
            value={parts[id] ?? ''}
            onChange={(event) => onChange(withPart(value, id, event.target.value))}
          >
            <option value="">{t('choose')}</option>
            {choices.map((choice, index) => (
              <option key={choice.id} value={choice.id}>
                {numbered ? index + 1 : choice.text}
              </option>
            ))}
          </select>
        </label>
      ))}
    </>
  );
}

/** With buttons, so that it works with a keyboard, a screen reader and on every phone. */
function Ordering({ question: { options }, value, onChange }: Props) {
  const { t } = useTranslation();
  const list = useRef<HTMLOListElement>(null);
  const [moved, setMoved] = useState<{ to: number; by: number }>();
  const order = Array.isArray(value) && value.length > 0 ? value : options.map(({ id }) => id);
  const textOf = new Map(options.map(({ id, text }) => [id, text]));
  useEffect(() => {
    if (!moved) return;
    // The focus goes along with the item that was moved.
    const buttons = list.current?.children[moved.to]?.querySelectorAll('button') ?? [];
    const [up, down] = buttons;
    const [wanted, other] = moved.by < 0 ? [up, down] : [down, up];
    (wanted?.disabled ? other : wanted)?.focus();
  }, [moved]);
  const move = (from: number, by: 1 | -1) => {
    const next = [...order];
    next.splice(from + by, 0, ...next.splice(from, 1));
    onChange(next);
    setMoved({ to: from + by, by });
  };
  return (
    <>
      <p className="text-sm text-slate-600">{t('orderHint')}</p>
      <ol ref={list}>
        {order.map((id, index) => (
          <li
            key={index}
            className="mt-2 flex items-center gap-2 rounded border border-slate-300 py-1 ps-3 pe-1"
          >
            <span className="tabular-nums">{index + 1}.</span>
            <bdi className="min-w-0 grow break-words">
              <MathText text={textOf.get(id) ?? ''} />
            </bdi>
            {([-1, 1] as const).map((by) => (
              <Button
                key={by}
                aria-label={t(by < 0 ? 'moveUp' : 'moveDown', { name: textOf.get(id) })}
                disabled={!order[index + by]}
                onClick={() => move(index, by)}
              >
                <span aria-hidden="true">{by < 0 ? '↑' : '↓'}</span>
              </Button>
            ))}
          </li>
        ))}
      </ol>
      <p role="status" className="sr-only">
        {moved && t('nowAtPlace', { name: textOf.get(order[moved.to]!), number: moved.to + 1 })}
      </p>
    </>
  );
}

function Gaps({ question: { text, choices }, value, onChange }: Props) {
  const { t } = useTranslation();
  const parts = partsOf(value);
  return (
    <div dir="auto" className="leading-[3.25rem] break-words whitespace-pre-line">
      {/* Every second part is the number of a gap. */}
      {text.split(GAPS).map((part, index) => {
        if (index % 2 === 0) return <MathText key={index} text={part} />;
        const shared = {
          'aria-label': t('gap', { number: part }),
          value: parts[part] ?? '',
          onChange: ({ target }: { target: { value: string } }) =>
            onChange(withPart(value, part, target.value)),
        };
        return choices.length > 0 ? (
          <select
            key={index}
            className={`max-w-full align-middle leading-normal ${INPUT}`}
            {...shared}
          >
            <option value="">{t('choose')}</option>
            {choices.map((choice) => (
              <option key={choice.id} value={choice.id}>
                {choice.text}
              </option>
            ))}
          </select>
        ) : (
          <input
            key={index}
            dir="auto"
            autoComplete="off"
            size={14}
            maxLength={200}
            onKeyDown={noSubmit}
            className={`max-w-full align-middle leading-normal ${INPUT}`}
            {...shared}
          />
        );
      })}
    </div>
  );
}
