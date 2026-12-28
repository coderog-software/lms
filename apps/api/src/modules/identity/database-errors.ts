import { ProblemException } from '../../http/problem.js';

/** Turns a broken database rule into a clear answer. Other errors pass through. */
export async function translateConflicts<T>(
  work: Promise<T>,
  problems: Record<string, [code: string, title: string]>,
): Promise<T> {
  try {
    return await work;
  } catch (error) {
    const cause = (error as { cause?: unknown }).cause ?? error;
    const { constraint } = cause as { constraint?: string };
    const problem = constraint ? problems[constraint] : undefined;
    if (problem) throw new ProblemException(409, ...problem);
    throw error;
  }
}
