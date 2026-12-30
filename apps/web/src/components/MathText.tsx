import type katex from 'katex';
import { useEffect, useState } from 'react';

type Katex = typeof katex;
let loaded: Katex | undefined;

/** `\( … \)` within a line, and `$$ … $$` on a line of its own. */
const MATHS = /\\\((.+?)\\\)|\$\$(.+?)\$\$/gs;
export const hasMaths = (text: string): boolean => text.search(MATHS) >= 0;

/** The program that draws formulas is large, so only pages with a formula load it. */
function useKatex(needed: boolean): Katex | undefined {
  const [program, setProgram] = useState(() => loaded);
  useEffect(() => {
    if (!needed || program) return;
    let here = true;
    import('katex').then(
      (module) => {
        loaded = module.default;
        if (here) setProgram(() => loaded);
      },
      // Without it, people still see how the formula was written.
      () => undefined,
    );
    return () => {
      here = false;
    };
  }, [needed, program]);
  return program;
}

/** Text of a question. Formulas in it are written in LaTeX, and screen readers can read them. */
export function MathText({ text }: { text: string }) {
  const program = useKatex(hasMaths(text));
  if (!program || !hasMaths(text)) return text;
  const parts = [];
  let end = 0;
  for (const match of text.matchAll(MATHS)) {
    const displayMode = match[2] !== undefined;
    parts.push(text.slice(end, match.index));
    parts.push(
      <span
        key={match.index}
        dir="ltr"
        className={displayMode ? 'block overflow-x-auto py-2' : 'inline-block max-w-full'}
        // Safe: KaTeX makes this from the formula, and `trust` keeps links and HTML out.
        dangerouslySetInnerHTML={{
          __html: program.renderToString(match[1] ?? match[2]!, {
            output: 'mathml',
            displayMode,
            throwOnError: false,
            trust: false,
            maxExpand: 200,
            maxSize: 20,
          }),
        }}
      />,
    );
    end = match.index + match[0].length;
  }
  return [...parts, text.slice(end)];
}
