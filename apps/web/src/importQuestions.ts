import type { NewQuestion } from '@coderog/contracts';

export interface Imported {
  questions: NewQuestion[];
  /** Parts that could not be read, with the line where they start. */
  problems: { line: number; text: string }[];
}

interface Block {
  line: number;
  text: string;
}

/**
 * Reads questions from text in the Aiken or GIFT format, which Moodle and many other systems write.
 * Nothing leaves the device before the teacher has seen the result.
 */
export function importQuestions(source: string): Imported {
  const text = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const isAiken = /^ANSWER:\s*[A-Z]\s*$/im.test(text) && !/^[^\n]*(?<!\\)\{/m.test(text);
  return isAiken ? readAiken(text) : readGift(text);
}

/** Parts with an empty line between them, or that end with a certain line. */
function blocksOf(text: string, isLast: RegExp, comment?: RegExp): Block[] {
  const blocks: Block[] = [];
  let open: Block | null = null;
  text.split('\n').forEach((line, index) => {
    if (comment?.test(line)) return;
    if (line.trim() === '') {
      open = null;
      return;
    }
    if (open) open.text += `\n${line}`;
    else blocks.push((open = { line: index + 1, text: line }));
    if (isLast.test(line)) open = null;
  });
  return blocks;
}

function collect(blocks: Block[], read: (text: string) => NewQuestion | null): Imported {
  const questions: NewQuestion[] = [];
  const problems: Imported['problems'] = [];
  for (const { line, text } of blocks) {
    const question = read(text);
    if (question && fits(question)) questions.push(question);
    else problems.push({ line, text: text.trim().slice(0, 100) });
  }
  return { questions, problems };
}

/** The limits of the server, so that one bad question does not stop the others. */
function fits(question: NewQuestion): boolean {
  const between = (text: string, most: number) => text.trim() !== '' && text.length <= most;
  if (!between(question.text, 5000) || (question.explanation ?? '').length > 2000) return false;
  switch (question.kind) {
    case 'single':
    case 'multiple':
      return (
        question.options.length >= 2 &&
        question.options.length <= 10 &&
        question.options.every(({ text }) => between(text, 1000)) &&
        question.options.some(({ correct }) => correct)
      );
    case 'short':
      return question.accepted.length <= 20 && question.accepted.every((one) => between(one, 200));
    case 'matching':
      return (
        question.pairs.length >= 2 &&
        question.pairs.length <= 20 &&
        question.pairs.every(({ left, right }) => between(left, 200) && between(right, 200))
      );
    default:
      return true;
  }
}

// --- Aiken ------------------------------------------------------------------------

/** A question, then lines such as `A. Paris` or `B) Rome`, then `ANSWER: A`. */
function readAiken(text: string): Imported {
  // Not every file has empty lines between its questions.
  return collect(blocksOf(text, /^\s*ANSWER:/i), (block) => {
    const question: string[] = [];
    const options: { letter: string; text: string }[] = [];
    let answer = '';
    for (const line of block.split('\n')) {
      const option = /^\s*([A-Z])[.)]\s+(.+)$/.exec(line);
      const right = /^\s*ANSWER:\s*([A-Z])\s*$/i.exec(line);
      if (right) answer = right[1]!.toUpperCase();
      else if (option) options.push({ letter: option[1]!, text: option[2]!.trim() });
      else if (options.length > 0) return null;
      else question.push(line.trim());
    }
    if (!options.some(({ letter }) => letter === answer)) return null;
    return {
      kind: 'single',
      text: question.join('\n'),
      options: options.map(({ letter, text }) => ({ text, correct: letter === answer })),
    };
  });
}

// --- GIFT -------------------------------------------------------------------------

/** Characters with a backslash in front are hidden from the reader and put back at the end. */
const SPECIAL = '~=#{}:';
const hide = (text: string) =>
  text.replace(/\\([~=#{}:])/g, (_, sign: string) =>
    String.fromCharCode(0xe000 + SPECIAL.indexOf(sign)),
  );
const show = (text: string) =>
  text
    .replace(/[\ue000-\ue005]/g, (sign) => SPECIAL[sign.charCodeAt(0) - 0xe000]!)
    .replace(/\\n/g, '\n')
    .trim();

/** The text of a question, which can be HTML. */
function plain(text: string): string {
  const format = /^\s*\[(html|markdown|plain|moodle)\]/i.exec(text);
  const rest = text.slice(format?.[0].length ?? 0);
  if (format?.[1]!.toLowerCase() !== 'html') return show(rest);
  const document = new DOMParser().parseFromString(
    show(rest).replace(/<br\s*\/?>|<\/p>/gi, '$&\n'),
    'text/html',
  );
  return (document.body.textContent ?? '').trim();
}

const CATEGORY = /^\s*\$CATEGORY:/i;

function readGift(text: string): Imported {
  let topic = '';
  const result: Imported = { questions: [], problems: [] };
  for (const part of blocksOf(text, CATEGORY, /^\s*\/\//)) {
    if (CATEGORY.test(part.text)) {
      // Such as `$course$/top/Algebra`. The last name says the most.
      const name = part.text.replace(CATEGORY, '').split('/').at(-1)!;
      topic = /\$|^\s*top\s*$/.test(name) ? '' : name.trim().slice(0, 100);
      continue;
    }
    const { questions, problems } = collect([part], readGiftQuestion);
    result.questions.push(...questions.map((one) => ({ ...one, ...(topic && { topic }) })));
    result.problems.push(...problems);
  }
  return result;
}

function readGiftQuestion(block: string): NewQuestion | null {
  const text = hide(block).replace(/^\s*::[\s\S]*?::/, '');
  const match = /^([^{}]*)\{([^{}]*)\}([^{}]*)$/.exec(text);
  if (!match) return null;
  const [, before = '', inside = '', after = ''] = match;
  // The answer belongs where the brackets are, when more text follows.
  const question = plain(after.trim() ? `${before.trimEnd()} _____ ${after.trimStart()}` : before);
  const [answers = '', explanation = ''] = inside.split('####');
  const base = { text: question, ...(explanation.trim() && { explanation: plain(explanation) }) };
  const given = answers.trim();
  if (given === '') return { ...base, kind: 'essay' };

  const fact = /^(T|TRUE|F|FALSE)\s*(#[\s\S]*)?$/i.exec(given);
  if (fact) return { ...base, kind: 'true_false', correct: /^T/i.test(fact[1]!) };
  if (given.startsWith('#')) return readNumber(base, given.slice(1));

  const choices = [...given.matchAll(/([=~])\s*(?:%(-?[\d.]+)%)?([^=~]*)/g)].map(
    ([, sign, percent, rest = '']) => ({
      right: percent === undefined ? sign === '=' : Number(percent) > 0,
      isShort: sign === '=',
      // What follows # is a comment on this answer.
      text: show(rest.split('#')[0]!),
    }),
  );
  if (choices.length === 0) return null;
  if (choices.every(({ isShort, text }) => isShort && text.includes('->'))) {
    const pairs = choices.map(({ text }) => text.split('->').map((side) => side.trim()));
    return {
      ...base,
      kind: 'matching',
      pairs: pairs.filter(([left]) => left).map(([left = '', right = '']) => ({ left, right })),
      extras: pairs.filter(([left]) => !left).map(([, text = '']) => ({ text })),
    };
  }
  if (choices.every(({ isShort }) => isShort)) {
    return {
      ...base,
      kind: 'short',
      accepted: choices.filter(({ right }) => right).map(({ text }) => text),
    };
  }
  const options = choices.map(({ right, text }) => ({ text, correct: right }));
  return options.filter(({ correct }) => correct).length === 1
    ? { ...base, kind: 'single', options }
    : { ...base, kind: 'multiple', options, partial: true };
}

/** `5`, `5:0.1` or `1..5`, also with `=` in front of the best answer. */
function readNumber(
  base: { text: string; explanation?: string },
  given: string,
): NewQuestion | null {
  const value = given
    .trim()
    .replace(/^=\s*(%100%)?/, '')
    .split(/[=~#]/)[0]!
    .trim();
  const range = /^(-?[\d.]+)\s*\.\.\s*(-?[\d.]+)$/.exec(
    value.replace(/(\d)\.\.(?=[-\d])/, '$1 .. '),
  );
  const [answer, tolerance] = range
    ? [(Number(range[1]) + Number(range[2])) / 2, (Number(range[2]) - Number(range[1])) / 2]
    : value.split(':').map(Number);
  if (answer === undefined || !Number.isFinite(answer)) return null;
  if (tolerance !== undefined && !(tolerance >= 0)) return null;
  return {
    ...base,
    kind: 'numeric',
    answer: String(Number(answer.toPrecision(12))),
    tolerance: Number((tolerance ?? 0).toPrecision(12)),
  };
}
