import { createHash, randomBytes, randomInt } from 'node:crypto';
import {
  type AnswerValue,
  calculate,
  chooseValues,
  fillIn,
  GAP,
  type PaperQuestion,
  type QuestionInput,
  readNumbers,
} from '@coderog/contracts';
import type { answers, questions } from '../../database/schema.js';
import { ProblemException } from '../../http/problem.js';

type StoredQuestion = typeof questions.$inferSelect;
/** `penaltyPercent`: of its section, or of the quiz. */
export type QuestionRow = StoredQuestion & { penaltyPercent: number };
export type AnswerRow = typeof answers.$inferSelect;
type Content = StoredQuestion['content'];
type Choice = { id: string; text: string };

const newId = () => randomBytes(4).toString('hex');
const withIds = <T extends { id?: string | undefined; text: string }>(items: T[]) =>
  items.map((item) => ({ ...item, id: item.id ?? newId() }));

// --- What the database keeps ----------------------------------------------------------

export type QuestionColumns = ReturnType<typeof toColumns>;
export function toColumns(input: QuestionInput) {
  const { kind, points, explanation, topic, difficulty, picture } = input;
  return {
    kind,
    // Without the answers, because students get this text.
    text: kind === 'blanks' ? gapsOf(input.text).text : input.text,
    points,
    explanation,
    topic,
    difficulty,
    pictureId: picture?.fileId ?? null,
    pictureAlt: picture?.alt ?? '',
    content: contentOf(input),
  };
}

function gapsOf(text: string): { text: string; gaps: { id: string; accepted: string[] }[] } {
  const gaps: { id: string; accepted: string[] }[] = [];
  const plain = text.replace(GAP, (_all, inside: string) => {
    const id = String(gaps.length + 1);
    gaps.push({ id, accepted: inside.split('|').map((answer) => answer.trim()) });
    return `[[${id}]]`;
  });
  return { text: plain, gaps };
}

function contentOf(input: QuestionInput): Content {
  switch (input.kind) {
    case 'single':
      return { options: withIds(input.options) };
    case 'multiple':
      return { options: withIds(input.options), partial: input.partial };
    case 'true_false':
      return { correct: input.correct };
    case 'short':
      return { accepted: input.accepted };
    case 'numeric': {
      const { answer, tolerance, toleranceIn, unit, variables } = input;
      return { answer, tolerance, toleranceIn, unit, variables };
    }
    case 'matching': {
      // Two pairs can have the same right side. It is one choice then.
      const choices = new Map<string, Choice>();
      const choice = (text: string, id?: string) => {
        const found = choices.get(text) ?? { id: id ?? newId(), text };
        choices.set(text, found);
        return found.id;
      };
      const pairs = input.pairs.map(({ id, left, rightId, right }) => ({
        id: id ?? newId(),
        left,
        rightId: choice(right, rightId),
      }));
      for (const { id, text } of input.extras) choice(text, id);
      return { pairs, choices: [...choices.values()], partial: input.partial };
    }
    case 'ordering':
      return { items: withIds(input.items), partial: input.partial };
    case 'blanks': {
      const { fromList, extras, partial } = input;
      return { gaps: gapsOf(input.text).gaps, fromList, extras, partial };
    }
    case 'essay':
      return {};
  }
}

/** The other way round, for the people who write questions. */
export function toInput(row: StoredQuestion): QuestionInput {
  const { kind, points, explanation, topic, difficulty, content } = row;
  const base = {
    kind,
    text: row.text,
    points,
    explanation,
    topic,
    difficulty,
    picture: row.pictureId ? { fileId: row.pictureId, alt: row.pictureAlt } : null,
  };
  switch (kind) {
    case 'multiple':
      return { ...base, partial: false, ...content } as QuestionInput;
    case 'matching': {
      const used = new Set(content.pairs!.map(({ rightId }) => rightId));
      const text = new Map(content.choices!.map((choice) => [choice.id, choice.text]));
      return {
        ...base,
        kind,
        pairs: content.pairs!.map((pair) => ({ ...pair, right: text.get(pair.rightId)! })),
        extras: content.choices!.filter(({ id }) => !used.has(id)),
        partial: content.partial!,
      };
    }
    case 'blanks': {
      const accepted = new Map(content.gaps!.map((gap) => [gap.id, gap.accepted]));
      return {
        ...base,
        kind,
        text: row.text.replace(GAP, (_all, id: string) => `[[${accepted.get(id)!.join('|')}]]`),
        fromList: content.fromList!,
        extras: content.extras!,
        partial: content.partial!,
      };
    }
    default:
      return { ...base, ...content } as QuestionInput;
  }
}

/** Refuses a formula that has no result for some of the values that students can get. */
export function checkFormula(input: QuestionInput): void {
  if (input.kind !== 'numeric') return;
  const { answer, variables } = input;
  // The corners first, because a division by zero is mostly there.
  const samples = [() => 0, () => 0.999_999, ...Array.from({ length: 50 }, () => Math.random)];
  if (samples.some((random) => calculate(answer, chooseValues(variables, random)) === null)) {
    throw new ProblemException(
      422,
      'wrong_formula',
      'This formula has no result for some of the values',
    );
  }
}

/** Whether answers to the old question still make sense for the new one. */
export function sameShape(
  old: Pick<StoredQuestion, 'kind' | 'content'>,
  now: Pick<StoredQuestion, 'kind' | 'content'>,
): boolean {
  const ids = ({ options, pairs, choices, items, gaps }: Content) =>
    [options, pairs, choices, items, gaps]
      .map((list) =>
        (list ?? [])
          .map(({ id }) => id)
          .sort()
          .join(),
      )
      .join(';');
  // Other variables would give students other numbers than those they worked with.
  const rest = ({ variables = [], fromList = false }: Content) =>
    JSON.stringify([fromList, variables.map(({ name, min, max, step }) => [name, min, max, step])]);
  return (
    old.kind === now.kind &&
    ids(old.content) === ids(now.content) &&
    rest(old.content) === rest(now.content)
  );
}

// --- Marking --------------------------------------------------------------------------

export function fitsQuestion({ kind, content }: QuestionRow, value: AnswerValue): boolean {
  if (value === null) return true;
  const isOneOf = (list: { id: string }[], id: string) => list.some((one) => one.id === id);
  const isMap = typeof value === 'object' && !Array.isArray(value);
  switch (kind) {
    case 'single':
      return typeof value === 'string' && isOneOf(content.options!, value);
    case 'multiple':
      return Array.isArray(value) && value.every((id) => isOneOf(content.options!, id));
    case 'true_false':
      return typeof value === 'boolean';
    case 'short':
    case 'numeric':
    case 'essay':
      return typeof value === 'string';
    case 'matching':
      return (
        isMap &&
        Object.entries(value).every(
          ([pair, choice]) => isOneOf(content.pairs!, pair) && isOneOf(content.choices!, choice),
        )
      );
    case 'ordering':
      return (
        Array.isArray(value) &&
        value.length === content.items!.length &&
        content.items!.every(({ id }) => value.includes(id))
      );
    case 'blanks':
      return isMap && Object.keys(value).every((id) => isOneOf(content.gaps!, id));
  }
}

/** Capitals, spaces and different ways to write the same letter do not make an answer wrong. */
const normal = (text: string) =>
  text.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('en');
const isAccepted = (accepted: string[], given: string) =>
  accepted.some((one) => normal(one) === normal(given));

export function isBlank(value: AnswerValue): boolean {
  if (value === null) return true;
  if (typeof value === 'string') return value.trim() === '';
  if (typeof value === 'boolean') return false;
  return Object.values(value).every((part) => part.trim() === '');
}

const round = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
/** What a wrong answer costs. */
export const penaltyOf = ({ kind, points, penaltyPercent }: QuestionRow) =>
  kind === 'essay' ? 0 : round((points * penaltyPercent) / 100);

/** Points for an answer, below zero when a wrong one costs some. Null: a person has to mark it. */
export function markAnswer(question: QuestionRow, value: AnswerValue, seed: string): number | null {
  if (value === null || isBlank(value)) return 0;
  if (question.kind === 'essay') return null;
  const right = rightShare(question, value, seed);
  if (right === 1) return question.points;
  if (right > 0 && question.content.partial) return round(question.points * right);
  // Never minus zero.
  return 0 - penaltyOf(question);
}

/** Which part of an answer is right, from 0 to 1. */
function rightShare(question: QuestionRow, value: NonNullable<AnswerValue>, seed: string): number {
  const { kind, content } = question;
  const share = (list: { id: string }[], isRight: (id: string, index: number) => boolean) =>
    list.filter(({ id }, index) => isRight(id, index)).length / list.length;
  const parts = value as Record<string, string>;
  switch (kind) {
    case 'single':
    case 'multiple': {
      const chosen = new Set(Array.isArray(value) ? value : [value]);
      const right = content.options!.filter(({ correct }) => correct);
      const hits = right.filter(({ id }) => chosen.has(id)).length;
      return Math.max(0, hits - (chosen.size - hits)) / right.length;
    }
    case 'true_false':
      return Number(value === content.correct);
    case 'short':
      return Number(isAccepted(content.accepted!, value as string));
    case 'numeric': {
      const right = resultOf(question, valuesFor(question, seed));
      if (right === null) return 0;
      const { tolerance = 0, toleranceIn } = content;
      const allowed = toleranceIn === 'percent' ? Math.abs(right * tolerance) / 100 : tolerance;
      // Computers cannot write 0.1 exactly.
      const margin = allowed + Math.abs(right) * 1e-9 + 1e-12;
      return Number(
        readNumbers(value as string).some((given) => Math.abs(given - right) <= margin),
      );
    }
    case 'matching': {
      const wanted = new Map(content.pairs!.map((pair) => [pair.id, pair.rightId]));
      return share(content.pairs!, (id) => parts[id] === wanted.get(id));
    }
    case 'ordering':
      return share(content.items!, (id, index) => (value as string[])[index] === id);
    case 'blanks': {
      const accepted = new Map(content.gaps!.map((gap) => [gap.id, gap.accepted]));
      return share(content.gaps!, (id) => isAccepted(accepted.get(id)!, parts[id] ?? ''));
    }
    case 'essay':
      return 0;
  }
}

/** The numbers of one attempt. They stay the same on every device and at every marking. */
function valuesFor({ id, content }: StoredQuestion, seed: string): Record<string, number> {
  return chooseValues(content.variables ?? [], (name) => {
    const hash = createHash('sha256').update(`${seed}:${id}:${name}`).digest();
    return hash.readUIntBE(0, 6) / 2 ** 48;
  });
}
const resultOf = ({ content }: StoredQuestion, values: Record<string, number>) =>
  calculate(content.answer!, values);

// --- The paper of one student ---------------------------------------------------------

/** The order differs between attempts, and stays the same within one, on every device. */
export function shuffled<T extends { id: string }>(items: T[], seed: string): T[] {
  const key = ({ id }: T) => createHash('sha1').update(`${seed}:${id}`).digest('hex');
  return items
    .map((item) => ({ item, key: key(item) }))
    .sort((a, b) => (a.key < b.key ? -1 : 1))
    .map(({ item }) => item);
}

/** Chosen for good when an attempt starts. Questions from earlier attempts come last. */
export function drawQuestions(from: { id: string }[], count: number, seen: Set<string>): string[] {
  const pool = from.map(({ id }) => id);
  for (let last = pool.length - 1; last > 0; last--) {
    const other = randomInt(last + 1);
    [pool[last], pool[other]] = [pool[other]!, pool[last]!];
  }
  return [...pool.filter((id) => !seen.has(id)), ...pool.filter((id) => seen.has(id))].slice(
    0,
    count,
  );
}

export type Shown = 'nothing' | 'points' | 'solutions';

/** One question with the answer of one student. The solution is in it only with `solutions`. */
export function toPaperQuestion(
  question: QuestionRow,
  answer: AnswerRow | undefined,
  { seed, shuffle, show }: { seed: string; shuffle: boolean; show: Shown },
): PaperQuestion {
  const { id, kind, points, content, cancelled } = question;
  const values = kind === 'numeric' ? valuesFor(question, seed) : {};
  const order = <T extends { id: string }>(items: T[]) => (shuffle ? shuffled(items, seed) : items);
  const plain = (items: Choice[]) => items.map((item) => ({ id: item.id, text: item.text }));
  return {
    id,
    sectionId: question.sectionId,
    kind,
    text: fillIn(question.text, values),
    points,
    penalty: penaltyOf(question),
    picture: question.pictureId ? { fileId: question.pictureId, alt: question.pictureAlt } : null,
    options: content.items
      ? plain(mixedUp(content.items, seed))
      : content.pairs
        ? content.pairs.map((pair) => ({ id: pair.id, text: pair.left }))
        : plain(order(content.options ?? [])),
    choices: choicesOf(content, seed),
    unit: content.unit ?? '',
    answer: answer?.value ?? null,
    checked: answer?.checked ?? false,
    result:
      show === 'nothing'
        ? null
        : {
            points: cancelled ? points : answer ? answer.points : 0,
            feedback: answer?.feedback ?? '',
            solution:
              show === 'solutions'
                ? {
                    ...solution(question, values),
                    explanation: fillIn(question.explanation, values),
                  }
                : null,
            cancelled,
          },
  };
}

/** Never in the right order, which would give the answer away. */
function mixedUp(items: Choice[], seed: string): Choice[] {
  const mixed = shuffled(items, seed);
  return mixed.every((item, index) => item === items[index])
    ? [...mixed.slice(1), mixed[0]!]
    : mixed;
}

/** Always mixed: the order in which they were written would give the answers away. */
function choicesOf(content: Content, seed: string): Choice[] {
  if (content.choices) return shuffled(content.choices, seed);
  if (!content.fromList) return [];
  const words = [...content.gaps!.map(({ accepted }) => accepted[0]!), ...content.extras!];
  return shuffled(
    [...new Set(words)].map((text) => ({ id: text, text })),
    seed,
  );
}

function solution(
  question: StoredQuestion,
  values: Record<string, number>,
): { correct: string[]; matches: Record<string, string> } {
  const { options, correct, accepted, answer, pairs, items, gaps } = question.content;
  const matches: Record<string, string> = {};
  for (const pair of pairs ?? []) matches[pair.id] = pair.rightId;
  for (const gap of gaps ?? []) matches[gap.id] = gap.accepted.join(' / ');
  if (options) return { correct: options.filter((o) => o.correct).map(({ id }) => id), matches };
  if (items) return { correct: items.map(({ id }) => id), matches };
  if (correct !== undefined) return { correct: [String(correct)], matches };
  if (answer !== undefined) {
    const result = resultOf(question, values);
    return { correct: result === null ? [] : [String(Number(result.toPrecision(10)))], matches };
  }
  return { correct: accepted ?? [], matches };
}
