import { createHash, randomBytes } from 'node:crypto';
import type { AnswerValue, PaperQuestion, QuestionInput } from '@coderog/contracts';
import type { answers, questions } from '../../database/schema.js';

export type QuestionRow = typeof questions.$inferSelect;
export type AnswerRow = typeof answers.$inferSelect;
type Content = QuestionRow['content'];

/** What the database keeps for a question. */
export function toColumns(input: QuestionInput) {
  const { kind, text, points, explanation } = input;
  return { kind, text, points, explanation, content: contentOf(input) };
}

function contentOf(input: QuestionInput): Content {
  switch (input.kind) {
    case 'single':
    case 'multiple':
      return {
        options: input.options.map(({ id, text, correct }) => ({
          id: id ?? randomBytes(4).toString('hex'),
          text,
          correct,
        })),
      };
    case 'true_false':
      return { correct: input.correct };
    case 'short':
      return { accepted: input.accepted };
    case 'essay':
      return {};
  }
}

/** The other way round, for the people who write questions. */
export const toInput = (row: QuestionRow): QuestionInput =>
  ({
    kind: row.kind,
    text: row.text,
    points: row.points,
    explanation: row.explanation,
    ...row.content,
  }) as QuestionInput;

/** Whether answers to the old question still make sense for the new one. */
export function sameShape(
  old: Pick<QuestionRow, 'kind' | 'content'>,
  now: Pick<QuestionRow, 'kind' | 'content'>,
): boolean {
  const ids = ({ options = [] }: Content) =>
    options
      .map(({ id }) => id)
      .sort()
      .join();
  return old.kind === now.kind && ids(old.content) === ids(now.content);
}

export function fitsQuestion({ kind, content }: QuestionRow, value: AnswerValue): boolean {
  if (value === null) return true;
  const known = (id: string) => content.options!.some((option) => option.id === id);
  switch (kind) {
    case 'single':
      return typeof value === 'string' && known(value);
    case 'multiple':
      return Array.isArray(value) && value.every(known);
    case 'true_false':
      return typeof value === 'boolean';
    case 'short':
    case 'essay':
      return typeof value === 'string';
  }
}

/** Capitals, spaces and different ways to write the same letter do not make an answer wrong. */
const normal = (text: string) =>
  text.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('en');

/** Points for an answer. Null: a person has to mark it. */
export function markAnswer(question: QuestionRow, value: AnswerValue): number | null {
  const { kind, content, points } = question;
  const blank = value === null || (typeof value === 'string' && value.trim() === '');
  if (blank) return 0;
  if (kind === 'essay') return null;
  return isRight(kind, content, value) ? points : 0;
}

function isRight(kind: QuestionRow['kind'], content: Content, value: AnswerValue): boolean {
  switch (kind) {
    case 'single':
    case 'multiple': {
      // Every right option and nothing else.
      const chosen = new Set(Array.isArray(value) ? value : [value]);
      return content.options!.every(({ id, correct }) => chosen.has(id) === correct);
    }
    case 'true_false':
      return value === content.correct;
    default:
      return (
        typeof value === 'string' &&
        content.accepted!.some((accepted) => normal(accepted) === normal(value))
      );
  }
}

/** The order differs between attempts, and stays the same within one, on every device. */
function shuffled<T extends { id: string }>(items: T[], seed: string): T[] {
  const key = ({ id }: T) => createHash('sha1').update(`${seed}:${id}`).digest('hex');
  return items
    .map((item) => ({ item, key: key(item) }))
    .sort((a, b) => (a.key < b.key ? -1 : 1))
    .map(({ item }) => item);
}

/**
 * Questions with the answers of one student. The right answers are in it only with
 * `show: 'solutions'`.
 */
export function toPaper(
  paper: QuestionRow[],
  given: Map<string, AnswerRow>,
  { seed, show }: { seed: string | null; show: 'nothing' | 'points' | 'solutions' },
): PaperQuestion[] {
  const order = <T extends { id: string }>(items: T[]) => (seed ? shuffled(items, seed) : items);
  return order(paper).map((question) => {
    const { id, kind, text, points, explanation, content } = question;
    const answer = given.get(id);
    return {
      id,
      kind,
      text,
      points,
      options: order(content.options ?? []).map((option) => ({ id: option.id, text: option.text })),
      answer: answer?.value ?? null,
      result:
        show === 'nothing'
          ? null
          : {
              points: answer ? answer.points : 0,
              feedback: answer?.feedback ?? '',
              solution: show === 'solutions' ? { correct: solution(content), explanation } : null,
            },
    };
  });
}

function solution({ options, correct, accepted }: Content): string[] {
  if (options) return options.filter((option) => option.correct).map(({ id }) => id);
  if (correct !== undefined) return [String(correct)];
  return accepted ?? [];
}
