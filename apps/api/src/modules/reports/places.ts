import type { Reach } from '../access/index.js';
import type { OrgUnitSummary } from '../organization/index.js';

/** A place and everything below it. */
export function below(units: OrgUnitSummary[], id: string): Set<string> {
  const found = new Set([id]);
  // A set that grows while it is read is read to its new end.
  for (const place of found) {
    for (const unit of units) if (unit.parentId === place) found.add(unit.id);
  }
  return found;
}

/** What is in both. */
export const both = (reach: Reach, places: Set<string>): Set<string> =>
  reach === 'all' ? places : new Set([...places].filter((id) => reach.has(id)));
