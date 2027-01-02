/** Formulas of questions with a number as their answer. No imports, so the web page can use it too. */

export interface FormulaVariable {
  name: string;
  min: number;
  max: number;
  step: number;
}

const FUNCTIONS: Record<string, (...values: number[]) => number> = {
  sqrt: Math.sqrt,
  abs: Math.abs,
  ln: Math.log,
  log: Math.log10,
  exp: Math.exp,
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  asin: Math.asin,
  acos: Math.acos,
  atan: Math.atan,
  /** Turns degrees into radians, as in `sin(rad(30))`. */
  rad: (degrees) => (degrees * Math.PI) / 180,
  deg: (radians) => (radians * 180) / Math.PI,
  round: (value, places = 0) => Number(`${Math.round(Number(`${value}e${places}`))}e${-places}`),
  min: Math.min,
  max: Math.max,
};
const CONSTANTS: Record<string, number> = { pi: Math.PI, e: Math.E };
/** Names that a variable cannot have. */
export const isReservedName = (name: string): boolean =>
  Object.hasOwn(FUNCTIONS, name) || Object.hasOwn(CONSTANTS, name);

const TOKEN = /\s*(?:(\d+(?:\.\d*)?(?:e[+-]?\d+)?|\.\d+)|([a-z][a-z0-9]*)|([-+*/^(),]))/iy;

/** Works a formula out. Null when it is not a formula, or has no result, such as 1/0. */
export function calculate(formula: string, values: Record<string, number> = {}): number | null {
  const tokens: string[] = [];
  TOKEN.lastIndex = 0;
  const text = formula.trim();
  while (TOKEN.lastIndex < text.length) {
    const match = TOKEN.exec(text);
    if (!match) return null;
    tokens.push(match[1] ?? match[2]?.toLowerCase() ?? match[3]!);
  }
  let at = 0;
  let depth = 0;
  const take = (token: string) => tokens[at] === token && ++at > 0;
  const fail = (): never => {
    throw new SyntaxError('Not a formula');
  };

  function sum(): number {
    if (++depth > 100) fail();
    let value = product();
    for (;;) {
      if (take('+')) value += product();
      else if (take('-')) value -= product();
      else break;
    }
    depth--;
    return value;
  }
  function product(): number {
    let value = signed();
    for (;;) {
      if (take('*')) value *= signed();
      else if (take('/')) value /= signed();
      else return value;
    }
  }
  function signed(): number {
    let sign = 1;
    while (tokens[at] === '-' || tokens[at] === '+') if (tokens[at++] === '-') sign = -sign;
    return sign * power();
  }
  function power(): number {
    const base = atom();
    // From the right: 2^3^2 is 2^9.
    return take('^') ? base ** signed() : base;
  }
  function atom(): number {
    const token = tokens[at++] ?? fail();
    if (token === '(') {
      const value = sum();
      return take(')') ? value : fail();
    }
    if (/^[\d.]/.test(token)) return Number(token);
    if (Object.hasOwn(values, token)) return values[token]!;
    if (Object.hasOwn(CONSTANTS, token)) return CONSTANTS[token]!;
    if (!Object.hasOwn(FUNCTIONS, token) || !take('(')) return fail();
    const parts = [sum()];
    while (take(',')) parts.push(sum());
    return take(')') ? FUNCTIONS[token]!(...parts) : fail();
  }

  try {
    const value = sum();
    return at === tokens.length && Number.isFinite(value) ? value : null;
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

/** A value for each variable. `random` gives numbers from 0 up to 1. */
export function chooseValues(
  variables: FormulaVariable[],
  random: (name: string) => number,
): Record<string, number> {
  return Object.fromEntries(
    variables.map(({ name, min, max, step }) => {
      const steps = Math.floor((max - min) / step + 1e-9) + 1;
      const value = min + Math.min(steps - 1, Math.floor(random(name) * steps)) * step;
      return [name, Number(value.toPrecision(12))];
    }),
  );
}

/** Puts the values where the text has a name in square brackets, such as `[a]`. */
export const fillIn = (text: string, values: Record<string, number>): string =>
  text.replace(/\[([a-z][a-z0-9]*)\]/gi, (all, name: string) =>
    Object.hasOwn(values, name.toLowerCase()) ? String(values[name.toLowerCase()]) : all,
  );

/**
 * The number that someone wrote: `3.5`, `3,5`, `1,000`, `3/4`, `2e5`, also with the digits of Arabic
 * and other scripts. In some countries `1,234` is more than a thousand and in others a little more
 * than one, so it gives both. Empty when it is no number.
 */
export function readNumbers(text: string): number[] {
  const plain = text
    .normalize('NFKC')
    // The digits of each script stand next to each other, from zero to nine.
    .replace(/\p{Nd}/gu, (digit) => {
      const code = digit.codePointAt(0)!;
      let zero = code;
      while (zero > code - 9 && /\p{Nd}/u.test(String.fromCodePoint(zero - 1))) zero--;
      return String(code - zero);
    })
    .replace(/[−–]/g, '-')
    .replace(/٫/g, '.')
    .replace(/[\s٬'’_]/g, '');
  const thousands = /^[-+]?[1-9]\d{0,2}(,\d{3})+(\.\d*)?$/.test(plain);
  const readings = [
    ...(thousands ? [plain.replaceAll(',', '')] : []),
    ...(plain.includes('.') ? [plain] : [plain.replace(',', '.')]),
  ];
  return [...new Set(readings)].flatMap((reading) => {
    const parts = reading.split('/');
    const isNumber = (part: string) => /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d{1,3})?$/i.test(part);
    if (parts.length > 2 || !parts.every(isNumber)) return [];
    const value = Number(parts[0]) / Number(parts[1] ?? 1);
    return Number.isFinite(value) ? [value] : [];
  });
}

/** Text of a question with gaps: `[[Paris|paris city]]` is a gap with two accepted answers. */
export const GAP = /\[\[([^[\]]+)\]\]/g;
