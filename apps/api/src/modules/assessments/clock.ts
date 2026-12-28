import { GRACE_SECONDS } from '@coderog/contracts';
import type { AssessmentRow, SubmissionRow } from './assessment-access.js';

const GRACE = GRACE_SECONDS * 1000;
type Rules = Pick<
  AssessmentRow,
  'kind' | 'opensAt' | 'dueAt' | 'acceptLate' | 'maxAttempts' | 'showResults' | 'showAnswers'
>;
type Work = Pick<SubmissionRow, 'status' | 'endsAt' | 'submittedAt'>;

/** All rules about time are here, and all of them use the clock of the server. */

const takesLate = ({ kind, acceptLate }: Rules) => kind === 'assignment' && acceptLate;

export const hasOpened = ({ opensAt }: Rules, now: Date) => !opensAt || opensAt <= now;

/** Nobody can begin any more. */
export const hasClosed = (rules: Rules, now: Date) =>
  rules.dueAt !== null && rules.dueAt <= now && !takesLate(rules);

/** The last moment for one student, who can have more time than others. */
function lastMoment(rules: Rules, { endsAt }: Work): Date | null {
  if (rules.kind === 'quiz') return endsAt;
  if (!rules.dueAt || takesLate(rules)) return null;
  return endsAt && endsAt > rules.dueAt ? endsAt : rules.dueAt;
}

/** Whether work that a student sends now still counts. */
export function inTime(rules: Rules, work: Work, now: Date): boolean {
  const last = lastMoment(rules, work);
  return !last || now.getTime() <= last.getTime() + GRACE;
}

export function isLate(rules: Rules, { submittedAt, endsAt }: Work): boolean {
  if (rules.kind === 'quiz' || !rules.dueAt || !submittedAt) return false;
  const due = endsAt && endsAt > rules.dueAt ? endsAt : rules.dueAt;
  return submittedAt.getTime() > due.getTime() + GRACE;
}

/** `running`: another student is still working on it. */
export function showsResults(rules: Rules, running: boolean, now: Date): boolean {
  if (rules.kind === 'assignment' || rules.showResults === 'at_once') return true;
  return !running && rules.dueAt !== null && now.getTime() > rules.dueAt.getTime() + GRACE;
}

/** Whether a student with this work can begin (once more). */
export const canStart = (rules: Rules, work: Work[], now: Date) =>
  hasOpened(rules, now) &&
  !hasClosed(rules, now) &&
  work.length < (rules.kind === 'quiz' ? rules.maxAttempts : 1) &&
  work.every(({ status }) => status !== 'active');

/** Null: no limit. */
export function endOf(
  { timeLimitMinutes, dueAt }: Pick<AssessmentRow, 'timeLimitMinutes' | 'dueAt'>,
  start: Date,
): Date | null {
  const limit = timeLimitMinutes && new Date(start.getTime() + timeLimitMinutes * 60_000);
  if (!limit) return dueAt;
  return dueAt && dueAt < limit ? dueAt : limit;
}
